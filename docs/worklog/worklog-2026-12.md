# Worklog — December 2026

## Task 2026-12-16 — "onboarding polish + non-blocking seeding + the contacts enterprise pass"

**Owner direction (shape):** "Polish Atrium & Vega Onboarding Flows,
Non-Blocking Background Seeding, and Smart Role-Aware Contacts, KYC &
Facility-Scoped Privileges." Five parts: (1) the properties onboarding
step must start cleanly at the top of the page and ask PROPERTY state
questions, not legal ones; (2) Step 4 must split Atrium vs Vega copy,
make Email standard+default and WhatsApp an explicit opt-in with
concrete impact notes; (3) Step 5 had a literal `$Atrium` token and
Vega-only role examples; (4) finishing the wizard must NOT block on the
heavy practice-blueprint seeding — enter the workspace immediately and
seed in the background under a quiet status pill; (5) the New Contact
form needed clean enterprise logic: primary categories + Others,
role-/entity-aware KYC (no blanket DOB/NIN), a conditional
estate-operations section (never on Landlord/ordinary contacts), an
empty-estate escape with inline estate creation, structured duty
pickers with a live On-Duty/Closed badge, and a hard wall between
contact records and authenticated app accounts.

### PART 1 — vertical positioning + property-scope state questions (OnboardingWizard)

The wizard's scroll container kept the PREVIOUS step's scroll offset
when the user advanced, so Step 3 ("What kind of properties do you
manage?") opened partway down the page; the fixed `py-20` also pushed
the first heading ~80px+ down. Fix: a `scrollContainerRef` + effect
resets scroll to top on every `step` change, and the container padding
is now `py-10 sm:py-12`. State copy is product-scoped: Atrium gets
"Primary State — where your main property or estate is located" and
"Do you manage or have properties in other states? (optional —
multi-state portfolio)" with a property-appropriate multi-state
confirmation line (rent logic/notices follow the per-property tenancy
law); Vega keeps "Primary State of Operation" / "Also operate in…" —
the legal jurisdiction framing no longer bleeds into Atrium.

### PART 2 — Step 4: product-split channel copy, Email default, WhatsApp opt-in

The old single `WHATSAPP_RELEVANCE` string blended Vega legal examples
("Matter status updates, court-date alerts, and document-signing
requests to clients") into the Atrium step — cross-product copy bleed.
Now four per-product maps (relevance + skipped-channel impact for both
channels × Atrium/Vega/Komplete), looked up by `productName`. Atrium
reads rent/service-charge/maintenance examples; Vega reads
hearing/court-date/document-signing examples. `useEmail` defaults to
`true` (badge "Standard — selected", card listed first, "Skip Email" as
the opt-out) and `useWhatsapp` defaults to `false` (badge "Optional —
opt in", "Add WhatsApp"). Skipping either channel reveals a concrete
impact note (what falls back to email/in-app, who may never receive
documents, fallback delivery unavailable). The Next button no longer
dead-ends on the old `null` tri-state.

### PART 3 — Step 5: the `$Atrium` token, role copy, invite code

The "Yes — invite my team" helper was plain JSX text whose template
literal `${productName}` rendered VERBATIM ("…work in $Atrium"). Fixed
with product-aware example roles (Atrium: property/facility managers,
accountants, site supervisors; Vega: lawyers, paralegals, litigation
secretaries; Komplete: both) plus a real `{productName}` expression.
The default-role line is now product-aware ("Lawyers" on Vega, "Team
Members" elsewhere) and the invite-code panel copy is trimmed to the
one job (copy & share).

### PART 4 — non-blocking background seeding + seeded-defaults audit

`handleCompleteWizard` used to AWAIT the whole blueprint engine
(`applyBlueprint` — dozens of sequential addItem mutations for contact
types, document folders, checklists, templates) BEFORE calling
`onComplete()` — up to a minute of "Configuring your workspace…". Now
only the fast firm-settings write is awaited; `onComplete()` fires
first, and `startBlueprintInBackground()` hands the plan + prune to a
new module-level runner (`src/utils/setupProgress.ts`,
fire-and-forget, guarded against double-fire, closures survive wizard
unmount). Progress surfaces through `SetupProgressIndicator` (mounted
in App under an ErrorBoundary): a compact bottom-centre pill —
"Setting up your office… — Contact types (3/9) · you can keep working"
→ "Your office is ready" — pointer-events-none, named z-tier
`setupProgress: 2950` (above docked chrome, below the modal tier per
the R89 rule that passive pills never cover focused modal work), auto
fades ~7s after completion; failures point at Settings → Firm
Configuration re-run. `blueprintAppliedAt` is stamped optimistically
when a profile selection exists so the Getting-Started checklist's
"Pre-configure" item still ticks. Step 6 copy updated ("You'll enter
your workspace right away…"). Seeded-defaults audit: createFirm's
seeds are already product-aware and lean (Atrium: 6 property contact
categories, 6 property doc folders, 5 property event types; the
blueprint prunes non-matching stock rows) — no bloat to trim; the
fix was purely the blocking UX.

### PART 5 — New Contact enterprise pass (ContactForm + schema)

- **Schema/types** (`convex/schema.ts`, `src/types.ts`): contacts gain
  `kycDetails: v.optional(v.any())` (structured role-aware KYC extras),
  `dutySchedule: v.optional(v.any())` ({ days, startMinutes,
  endMinutes, alwaysOn }), and `facilityPropertyId` (nullableString) —
  explicitly documented as a directory/operations binding that NEVER
  grants app access. New `ContactKycDetails` / `ContactDutySchedule`
  TS types.
- **Category engine** (`src/utils/contactCategories.ts`, new): 17
  canonical category defs with alias resolution (DB rows win for value
  AND label — the Contacts directory groups by them), per-product
  primary sets (property: Landlord, Facility Manager, Tenant, Vendor,
  Agent; legal: Client, Lawyer, Opposing Counsel, Witness; Komplete:
  the trimmed union), Others sets (Government Official / Agency,
  Guarantor, Next of Kin, External Counsel / Inspector, …) plus any
  firm-created category.
- **Picker UI**: the blanket `<select id="contactCategory">` is
  replaced by primary chips + an "Others" popover with a per-category
  hint line; "+ Add New" stays.
- **Role-/entity-aware KYC**: `getKycFields(key, entity)` returns ONLY
  the relevant fields — tenant/guarantor/resident: NIN, occupation/
  employer, guarantor/next-of-kin, emergency contact; landlord:
  title-verification ref + remittance/settlement bank details (+ NIN
  individual / RC+TIN corporate); vendor/contractor: trade category,
  settlement details, SLA/insurance (company: RC+TIN, never personal
  DOB/NIN); FM/agent/caretaker: agency certification only; government:
  ministry + department ONLY — no personal fields by construction;
  legal categories keep the existing behaviour; ordinary contacts get
  a quiet "nothing needed" hint. Core identity fields keep their
  storage slots; extras persist via `kycDetails`.
- **Conditional estate-ops section**: auto-shown only for operational
  categories (FM / caretaker / PM-like name match), contacts that
  already hold a role, or an explicit quiet "+ Mark as estate
  operations staff" toggle — NEVER for Landlord or ordinary contacts.
  Landlords instead get a lightweight "Property association" accordion
  ("Landlord for this property" vs General/external →
  `facilityPropertyId`).
- **Empty-estate state**: when a role is picked and no estate exists,
  the form explains, allows saving with the role unassigned (attach
  later), and offers inline "+ Create Estate" (name + optional address
  → minimal managed property row, auto-linked to the role).
- **Structured duty schedule**: free-text "Duty hours" input retired.
  Day chips (Mon–Sun), start/end time selectors (30-min steps, defaults
  8:00 AM–6:00 PM), and an explicit "24/7 emergencies" toggle. The
  schedule renders the readable `dutyHours` string the Residents'
  Portal directory and Estate Operations views already display
  ("Mon–Sat · 8:00 AM – 6:00 PM" / "Available 24/7 for emergencies")
  and drives the LIVE "On duty now" / "Closed · Off duty" badge (with
  the "On duty · 24/7" state), computed on the Africa/Lagos clock via
  Intl and refreshed every minute. Legacy free-text notes are surfaced
  once ("Previous availability note: …") so the pickers visibly
  replace them; stored schedules are defensively sanitized.
- **Auth separation**: both the estate-ops and landlord-association
  sections state it in plain language — saving a contact never creates
  an app login or grants workspace access; facility/workspace
  privileges exist only when linked to a signed-up, verified workspace
  user (Settings → Team invite, then link).

Verification: root tsc 0 · vitest 5622 | 1 skipped (new
onboardingContactsPolish.test.ts, 23 pins: scroll reset + property
wording, per-product channel maps + defaults + impact notes, no
`$Atrium` literal, onComplete-before-seed ordering + pill tier
2950 below modal + pointer-events-none, schema fields, primary/Others
resolution with DB-row precedence, KYC profiles incl. government
NEVER getting DOB/NIN, estate-ops visibility rule, empty-estate
escape, schedule defaults/format/on-duty math incl. Sunday-off, auth
separation strings, sanitize + legacy hydration) · eslint 0 errors
(new files clean; the 5 rounded-xl warnings in the wizard are
pre-existing) · vite build 30.6s.

SHIP FIX (second commit, f1bcd43f → rebased ce41d832): the CI
ui-primitives gate correctly caught +4 raw form elements the rework
added (gate: 2146 → 2150). All NEW elements migrated to ui/ primitives
— Button variant='bare' with verbatim class strings for the chip rows
(category chips, Others popover items, duty-day chips, estate-ops
toggle, inline-estate actions — zero visual change, a11y semantics
free), Input primitives for the inline estate fields + the KYC grid,
ToggleSwitch for the 24/7 emergencies toggle — and the baseline
TIGHTENED to 2139 (ratchet can never grow back to the old level).

Production (2026-12-16): commit ce41d832 — CI Tests PASS · Deploy
Convex production backend PASS (schema: contacts.kycDetails /
dutySchedule / facilityPropertyId live) · Deploy Vercel production
frontend PASS · E2E smoke PASS · ops-live-verify 44/44 PASS ·
static-import chunk probe of the deployed bundle: wizard chunk carries
the property-scope state question + "Standard — selected" / "Optional
— opt in" badges + product-aware team roles + "Entering your
workspace…", contact chunk carries the empty-estate state, the
auth-separation wording, the On-Duty/Closed badge, 24/7 toggle,
Others, the landlord property-association block and the government/
tenant KYC field labels, main chunk carries "Setting up your office…"
/ "Your office is ready".

## 2026-12-19 — Phase 3 interaction polish (overlay-experience round, part 2)

Commit f7293e15 → merged to main as 9bcdcdcc → promoted (run 50511226968) and
verified live (version.json sha 9bcdcdcc, healthy, 16:34Z). Second half of the
product-wide Modal/Drawer/Interaction round: the Phase 3 list from the audit
(owner-approved) after Phase 1 + ATRIUM chunks 3 & 4 shipped earlier today.

- **DockedModal unification** (the audit's Phase 3 candidate): the ALOA dock's
  hand-rolled chrome (veil 2100 / panel 2101, own header, own main scroll,
  own behaviour wiring) is now ONE `<ModalShell position="right">` — shared
  focus trap, body scroll lock, stacked Escape, mount animation, keyboard-
  aware mobile sizing, safe-area header. The dock keeps its governed `docked`
  rung via the new `zTier` prop and its exact 480px/blur surface via cardClass
  (right/left positions REPLACE via cardClass — no max-w-md fight).
- **Form anatomy**: ModalShell gains an optional `subtitle` — the record
  identity line ("20 Westsyde Drive · Managed · Owner: …") rendered under the
  task title on BOTH hosting paths (registry ModalLayer + dock) via the new
  shared `src/overlays/recordIdentity.ts` (editMatter/editProperty/newProperty/
  editContact/editTask/editEvent/editDocument/editInvoice; defensive, never
  guesses, undefined when the record is unknown).
- **Unsaved-change protection** (behaviour standard): `closeGuard` registry +
  `useUnsavedFormGuard` — PropertyForm (reusing its own formTouched + confirm)
  and MatterForm now guard EVERY dismissal path (Escape via the stack,
  backdrop, header close, Cancel): dirty → in-product "Discard changes?"
  confirm; submit in flight → vetoed without a prompt. ConfirmDialogComponent
  was portal-to-body + escape-stack aligned in the same pass (clip + ESC race).
- **D12 remnant**: BillingMonitor's outbox detail drawer moved from
  `toastSub` (9998, ABOVE toasts) to `modalStack` + behaviour contract.
- **D9/D10 residual — designed decision**: AloaPanel adopts the scroll lock
  lock-only (trap + Escape keep their dictation-safe owners: requestClose
  still guards every close; a body scroll lock cannot interfere with capture).
- **D18 — wire**: BannerLayer is finally mounted in App (its queue has had a
  live producer since TASK 62 — the offline banner — and the `banner` 9990
  rung was reserved); offline users now actually SEE the offline banner. The
  dead OverlayProvider + the dead `presentation:'docked'` enum path deleted.
- **Next-tier drawers**: TrustDeleteReasonModal (trust ledger, VEGA) portaled
  + under the behaviour contract, busy-aware ESC, try/finally busy latch, and
  backdrop can no longer dismiss a required-reason flow.
- Verification: tsc 0 · vitest 348 files / 6,685 passed · eslint clean ·
  ui-primitives ratchet TIGHTENED 2122 → 2121 (the dock's hand-rolled close
  button deleted with its chrome) · vite build ok · main CI 5/5 green (Tests,
  E2E smoke, Staging, APK, CodeQL) · promote 50511226968 success → live
  version.json = 9bcdcdcc healthy.
- Tests: new `phase3InteractionPolish.test.ts` (22 pins incl. real unit tests
  for closeGuard stack discipline + recordIdentity); the Phase-1 dock pin
  upgraded to the stronger ModalShell contract.

## Task 2026-12-19 — "unit drawer uniformity, payment order & header switcher"

Task ID: 2
Agent: Interactive implementation (owner brief 2026-12-19)
Task: PracticePro (Atrium / Komplete) — make Quick Payment / Service Charge and New Message
share one cohesive, non-jarring interaction model while preserving theme tokens and recipient
safety; reorder the payment drawer; add the unit switcher.

Work Log:
- §1 Unified sub-drawer surface: NEW src/overlays/primitives/SubDrawer.tsx — the canonical
  drawer-from-a-drawer primitive (portal to document.body so an ancestor compositing hint can
  never re-contain a fixed panel into an inset box; absolute right-0 top-0 bottom-0 panel with
  the New Message motion (animate-in slide-in-from-right duration-300; reduced-motion resolves
  instantly via .sub-drawer-panel in index.css); dimmed+blurred veil bg-black/50 backdrop-blur-sm
  with click-outside dismissal (closeOnBackdropClick); named rungs nestedDrawerVeil/nestedDrawer
  (4700/4701) or drawerVeil/drawer (4500/4501); the behaviour contract (focus trap + scroll lock
  + stacked Escape) owned by the primitive so callers cannot double-register Escape).
  QuickPaymentDrawer refactored onto it (tier passthrough unchanged); ComposeModal drawer
  presentation refactored onto it (tier="nestedDrawer", closeOnBackdropClick={!loading}; its own
  escape registration is skipped in drawer mode — one handler per overlay). Centre presentation
  untouched. LOCKED unit recipient state untouched (tenancy-resolved identity card, no
  search/Select All/Add more).
- §2 Payment drawer ordering: tray body now runs summary → Record Payment Status (Paid On Time /
  Paid Late / Record Outstanding, still at the top) → receipt card → Change Status correction →
  advance note → Payment History (still interactive, onPeriodSelect untouched) → PARTIAL PAYMENT
  → ADVANCE PAYMENT (directly between Partial and Source Record per owner brief) → SOURCE RECORD
  → Late Payment Policy. Ordering contract annotated in code + pinned by tests. Receipt
  issuance/idempotency (receipts.issueReceipt, DUPLICATE_RECEIPT replay, derived-flag stripping,
  correction audit trail) byte-identical.
- §3 Unit Detail header switcher: UnitsCardsView drawer header carries Prev/Next (wraps across
  the property's units) + a quick unit dropdown (ui/Select) + "n of m" hint; LOCKED while the
  New Message draft is open (composeDrawerOpen: PropertyDetailView !!composePrefill &&
  composePresentation === 'drawer' → UnitsConsole → UnitsCardsView; controls disabled with the
  explanation + amber Locked cue). Switching remounts the detail band (key=unit.id) and resets
  drawer scroll — no stale Quick Payment state across units. Controls ride ui/Button (iconOnly)
  + ui/Select (ADR-0004; raw-element ratchet held at 2122).
- Cross-product deliverable (owner: "address the other prompts... not in total isolation"):
  docs/audits/2026-12-19-cross-product-reconciliation-atrium-vega-komplete.md — the ATRIUM OS
  programme and VEGA master prompt reconciled into one three-track operating model (shared
  platform / ATRIUM / VEGA), the KOMPLETE overlap map (Tier 1 inseparable surfaces:
  registry/nav, tokens/themes, overlay primitives, authz, documents, contacts, messaging rails,
  tasks/calendar), a deduped P0–P3 risk register, and the interleaved phase plan with the joint
  regression strategy. Round report: docs/ui-ergonomics/2026-12-19-unit-drawer-uniformity-round.md.

Verification: tsc 0 · eslint 0 + writer guards green · ADR-0004 ratchet held at 2122 (the
+3 raw elements the switcher briefly added were migrated to ui/ primitives) · vitest 348 files
/ 6684 passed (new: unitSubDrawerRound.test.ts, 13 contracts; overlayInteractionAudit.test.ts
re-contracted to the primitive) · vite build ok · Playwright harness (real built CSS, exact
drawer DOM) measured Light / Dark / OLED Black / Army dark / Army light: panel top=0,
bottom=viewport, right=viewport edge, veil blur(4px) z-4700, panel z-4701, switcher unclipped
inside the sticky header in every theme; screenshots in scripts/harness-shots/.

## 2026-12-20 — Skill-driven intelligence architecture: Phase 1 audit (no code changes)

Owner brief: evolve the existing intelligence architecture into a skill-driven system —
audit first, no implementation until the findings and plan are approved. Deliverable:

- **docs/audits/2026-12-20-skill-driven-intelligence-architecture-audit.md** — verified
  inventory (12-agent registry live/orphan status; monolithic AgencyHub chat assembly with
  getAgentKnowledge now wired but topicHint-less; 28-tool central registry behind
  ASSISTANT_ENGINE_ACCESS; the 2026-12-17 agent-system layer: A–F folder taxonomy, 8-level
  authority, sanitiser, 7-stage pipeline + 6 QC profiles, improvement-proposal regression
  loop), the seven findings the brief requires (retain / upgrade-into-skills mapping for the
  whole priority list / 5 duplication clusters / 10 missing-infrastructure gaps / integration
  seams / security+perf+reliability concerns / smallest plan), the SkillSpec architecture
  (registry that REFERENCES folders + engines, never copies), progressive disclosure
  mechanics (catalogue → per-turn topicHint → budget-capped references → version tracking),
  phases 2–7 with gates, risks, non-goals, and the §16 acceptance-criteria mapping.
- Headline verdict: the foundation already exists and is deployed — what's missing is the
  skill as a first-class unit plus wiring (pipeline not DraftPro's production path; client
  ledger + 8/14 knowledge functions + instruction envelope + hybridSearch all zero-caller;
  sanitisation asymmetry across channels). Security findings flagged: chat-path delete role
  parity (top), write-only ai_output_logs, fail-open intent gate, ToS consent-withdrawal
  claim without a control. Recommend approving Phase 2 (Skill Registry v1) + Phase 3
  (progressive loading) as the first additive, reversible slice.
- Also this session: pushed the parked unit-drawer round (rebased to eceab39 over the
  incoming Phase-3 history; tsc 0, 6,706 vitest green, ratchet 2121, CI Tests/CodeQL/
  Staging green at audit time) and noted Dependabot's 10 alerts (1 critical) for a separate
  remediation round.
- Review copy: download/PracticePro_Skill_Driven_Intelligence_Architecture_Phase1_Audit.docx
  (+ .pdf) in the session workspace.

## 2026-12-20 — Skill-driven architecture: Phases 2–3 (owner go — registry v1 + progressive loading)

Owner approved Phase 2 (Skill Registry v1) + Phase 3 (progressive loading) as the first
additive, reversible slice. Both shipped as separate gated commits.

### Phase 2 — Skill Registry v1 (commit 663ce264)

- NEW `src/agent-system/skillCatalogue.ts` (pure, zero imports, Node-runner tested): the
  SkillSpec shape (activation triggers/taskTypes/requiredContext, domain, jurisdiction,
  product, procedure, folder-KEY references/templates, tool keys, outputContract with
  qcProfiles key, requires/conflictsWith, lifecycle status + version + changelog) and the
  first 8 skills — court_rules_compliance, authority_verification, pleading_drafting,
  affidavit_drafting, legal_opinion, document_qa (experimental: the QC gate is not on live
  paths until Phase 4 — honestly disclosed in the procedure), matter_intelligence,
  tenancy_compliance (ARIA). Selection is pure + deterministic: matchSkills enforces
  status/product/agent-binding/trigger/taskType/requiredContext, `requires` dependencies,
  and conflicts from EITHER side of a pair (earlier catalogue entry wins — a test caught
  the one-sided-check bug before it shipped). inferTaskTypeFromText reuses the existing
  intent signals (no new router). renderSkillCatalogueBlock is budget-capped (≤ 2600
  chars, prompt-size gate); renderSkillProcedures is instruction content that never
  spoofs the envelope/reference tags (tested).
- NEW `ai/skills/<key>/SKILL.md` × 8 — markdown-portable copies, drift-pinned by the Node
  suite (parse(render(spec)) === spec AND the file on disk parses to the spec). The broad
  `skills/` .gitignore pattern was anchored to `/skills/` so the seed registry can be
  tracked (root-level sandbox-artifact intent preserved).
- NEW `convex/skillDirectory.ts` — seedSkillDirectory (admin-only, idempotent by skillKey,
  retires removed entries), listSkills (catalogue order + per-firm overrides + the agents
  each skill is bound to), getSkillCatalogue (production lifecycle gate — tested/approved
  only; product + agent-binding + per-firm-disable filters), setSkillStatusForFirm —
  mirroring agentDirectory exactly. Schema: additive Layer 6 `skills` table
  (by_skillKey/by_firm/by_firm_status).
- registry.ts: skills bindings on aloa/aria/drafting/research/aldia — least privilege;
  unlisted agents (the four pending retirement per the audit) activate nothing.
- agent-system-check extended: no-phantom-skills (SKILL.md existence + binding resolution
  + seed idempotency), and the auth rule now understands Convex internals
  (client-unreachable by construction) and auth-delegating actions (first internal
  ctx.run call) — the three false positives that shipped with main are gone.
- Exit criterion held: skills registered, versioned, lifecycle-statused; the catalogue had
  zero consumers at this commit.

### Phase 3 — Progressive loading + chat orchestration (this commit)

- Per-turn selection: NEW `knowledgeSystem.getSkillContext` — the PII-stripped last user
  message is the topicHint (the same signal BRAIN/Rules & Forms already use); the query
  runs the pure matchSkills over the seeded registry and returns (a) matched procedures
  (instruction content) and (b) folder knowledge ranked by the EXISTING selectKnowledge
  under a folderIds allow-list derived from the matched skills ∩ the agent's folder
  assignments (skills inherit reference channels from folder assignments — no new join
  tables). Budget: 6 items / 12k chars per turn (tighter than the static block).
- Chat wiring: AloaChat fetches the always-present catalogue
  (skillDirectory.getSkillCatalogue → renderSkillCatalogueBlock) and the per-turn
  getSkillContext inside the queue's execute; failures degrade to plain chat (the static
  knowledge block remains the fallback — the Phase A payload guarantee is preserved).
- Instruction/data separation: renderInstructionEnvelope (built+tested 2026-12-17, unwired
  until now) wraps the assembled instructions in BOTH chat paths; matched-skill procedures
  ride inside the envelope; reference knowledge (per-turn or static) rides after it. The
  three outgoing payload lines are byte-identical in shape (stripPII(systemInstructionWithKnowledge
  + researchSuffix) ×3 — pinned by roundV1DPrivacy + aloaPhaseAKnowledge).
- Sanitisation asymmetry closed: BRAIN snippets, Rules & Forms text (both chat paths) and
  ALOA-X library titles now pass sanitiseReferenceData like folder knowledge always did.
- Tracking: aloaMessages gains additive `metadata` (server ALLOWED set extended) and the
  finalizer records { skills: [{skillKey, version}] } per turn; agentExecutions gains
  additive `skillVersions` (startExecution/completeExecution accept it).
- Execution ledger (thin, non-UI): streamDraft accepts optional executionLedger callbacks;
  chat-originated packet pre-drafts record startExecution('client_stream_draft') →
  complete/fail via the guarded draftExecutionLedger in AloaChat — a failed start disables
  the ledger for that run and ledger errors NEVER break drafting. DraftProEditor/
  DocumentForm ride the pipeline in Phase 4.
- AgentSystemPanel: a "Skill registry" card in the EXISTING admin panel — seed
  (initialise/refresh, seeded-state observable per the audit's §10 note), per-firm
  enable/disable, lifecycle status + bound agents + triggers shown. No new navigation, no
  skill pickers anywhere (non-goals §8).
- Tests: Node suite 85/85 (matchSkills lifecycle/product/binding/dependency/conflict/
  requiredContext, task-type inference order, catalogue budget, SKILL.md drift pins,
  rankByTopicHint); NEW vitest suite skillDrivenRound.test.ts (9 wiring pins);
  aloaPhaseAKnowledge Phase-A pin evolved to the envelope contract; knowledgeContext Node
  suite extended for hint-based re-ranking.

Verification: root tsc 0 · convex tsc 0 · eslint 0 (full battery) · ADR-0004 ratchet held
at 2121 · design-token gate green · all six writer/visibility allowlists green · vitest
351 files / 6,752 passed (1 skipped) · agent-system-check 74/74 · production vite build
ok (32s). Convex schema changes are additive only (`skills` table; two optional fields) —
the promote is a no-op for existing rows.

### Promote (2026-12-20) — Phases 2–3 live and verified

- Promote run **50524840840** (Deploy to Production, pinned `sha=6b9c2619b436…` = Phases 2–3 +
  the version bump): **success** — quality gate on the pinned commit green (typechecks ×2,
  identity audit, ratchet 2121, unit suite), Vercel prod + Convex prod deployed, live-verify
  probe green. Direct post-promote probes: `practice-pro-vega.vercel.app/version.json` →
  **sha 6b9c2619, healthy**; Convex production backend answered a live query (the
  skillDirectory / getSkillContext functions are live with it).
- Operator note: an earlier promote dispatch (run 50524681584) passed a SHORT sha and failed at
  checkout ("a branch or tag with the name could not be found") — the dispatch input must be
  the full 40-char sha (or blank for latest main). Re-dispatched with the full sha.
- Pre-existing observation (not from this round): the Cloudflare mirror
  (practice-pro-vega.prototypechigo.workers.dev) still serves build-1019's version.json — it
  has been stale across several successful promotes. Flagged for its own remediation round;
  Vercel + Convex remain the verified production targets.

## 2026-12-20 — Sentry Access product independence: audit matrix + security isolation + standalone self-serve (owner go — "get Sentry Access working as an independent product right away")

Owner authorization landed with a standing gate ("audit first, no new tables before approval") and
then the go-ahead in the same session. The audit matrix was produced first (code = source of
truth), published, and implementation ran in the same round with cross-tenant security FIRST.

### Audit (commit in this round, docs/audits/2026-12-20-sentry-access-independence-audit.md)

- Full Sentry-domain audit via three deep passes (frontend surface, Convex backend,
  security/commercial/integration). Matrix in five categories: already-working (pass lifecycle,
  /sentry portal 3-door auth + rotation, station lock-flip, CSV roster, HMAC sync core,
  3-layer entitlement, retention crons, test floor), incomplete (no Sentry-owned estate
  creation; no self-serve billing — vms absent from ADDON_CATALOG; no subscription period;
  single-use-only passes; false marketing claims), needs security-reliability fixes (8 holes
  + SSRF + signing gap), not implemented (offline sync-back, QR, Sentry PWA manifest, erasure
  endpoint — all disclosed, none claimed), N/A (red lines: no rent/service-charge/maintenance).
- Naming: the standalone product is **Sentry Access**; one engine, two modes (standalone flag /
  Atrium add-on). `convex/sentry.ts` is Atrium estate FINANCE (legacy name collision) — untouched.

### Phase 1 — cross-tenant security (H-1..H-8, S-1, S-2) — shipped FIRST, per the standing instruction

- **H-1** generateVisitorToken: property ↔ firm binding + no-firm callers rejected + unit
  binding when the resident has tenancies at the estate (a firm-1 resident could previously
  mint passes that verified at firm-2's gate).
- **H-2** syncExternalUnitStatus admin door: property ↔ firm binding (any staff session could
  previously flip another firm's tenancy accessStatus).
- **H-3** gate-surface security events (check-in rejections, denied entries, verify-invalids)
  now stamp the estate's firmId; getSentrySecurityReport filters swept rows by the caller's
  firm — other estates' attempted codes no longer leak into any firm's report.
- **H-4** /sentry/sync webhook: per-estate inbound secrets (`sentry_estate_settings.
  inboundSyncSecret`, 256-bit, generated/rotated/revealed/revoked via admin mutations, each
  audited WITHOUT the secret material); `X-Sentry-Estate` + `X-Sentry-Sync-Timestamp`
  (±5-min replay window) required on the estate path; body/header estate mismatch → 403;
  optional `eventId` dedupe ledger (`sentry_sync_events`, new additive table);
  30/min per-estate rate limit. The global env secret remains ONLY as a documented legacy
  fallback (flagged in the audit row actor). No single secret is a multi-tenant boundary any more.
- **H-5** roster import contact matching is firm-scoped (same phone under another firm no
  longer links resident PII across customers).
- **H-6** sendShiftCredentialsToEmail admin branch: estate ↔ firm binding (any staff session
  could previously exfiltrate any estate's shift credentials + quick-login link to an
  arbitrary email).
- **H-7** CSO security alerts require a propertyId match — unattributed platform-wide events
  no longer reach every CSO's view.
- **H-8** isFounderFirm: the user-controlled `firm.name.includes('practicepro')` entitlement
  bypass is dead (email/id anchors only).
- **S-1** outbound webhook SSRF guard (`sentrySyncSecurity.ts`, pure): localhost/private/
  link-local/CGNAT/metadata hosts + embedded-credentials URLs refused at SAVE (saveSentry-
  EstateSettings) and re-checked at DISPATCH (defense in depth; refusal audit-logged).
- **S-2** outbound gate events sign with the estate's own `outboundWebhookSecret` when set,
  else the legacy global, else unsigned-but-FLAGGED in the audit row (never silently trusted).
- New `properties.name` field (additive): the estate display name finally exists — readers
  have read `property.name` all along while the schema never had it.
- Tests: tests/unit/sentryAccessSecurity.test.ts (25 tests incl. a real signed-webhook run
  with replay/dedupe/rate-limit/legacy paths) + the roundSentry report fixture updated to the
  stamped shape (the deliberate contract change).

### Phase 2 — standalone self-serve + estate journey

- **Self-serve billing**: `vms` added to ADDON_CATALOG (Sentry Access — Visitor & Gate
  Management, ₦7,500/mo, applicable to property/unified/atrium/komplete, NEVER legal/vega).
  insertPaidAddonActivation (client + webhook paths) now lands BOTH the catalog row and the
  firm's inline `subscriptionAddons.vms` blob with `periodEndsAt` (+30d) AND grants
  `vmsEnabled` — no founder round-trip. startVmsAddonTrial grants the capability too.
  The entitlement gate gains the period-expiry arm (7-day grace → auto-expire;
  founder-managed rows without periodEndsAt unchanged). No new billing code paths beyond
  wiring into the existing Paystack-verified machinery.
- **createSentryEstate** (sentryOnboarding): the Sentry-owned estate entry point — one call
  creates the estate row (name/address/status; NO rent/lease/service-charge fields) + the
  sentry_estate_settings row (CSO portal/rotation/gate-log ready) + audit; same-name
  double-submit returns the SAME estate; firm-bound + entitlement-gated. The full journey
  (create → settings → CSV roster → passes live) is tested with zero Atrium flows.
- **UI**: SentryCsoPanel gained (a) the first-estate creator card (shown when the workspace
  has no estates), (b) the external-integration card (generate/rotate/reveal/revoke the
  estate sync secret, shown once, audited), (c) the outbound webhook URL field wired into
  the save (server-side SSRF guard). VisitorPortal gained the multi-entry pass toggle
  (ToggleSwitch primitive; ratchet held).

### Phase 3 — reusable passes + honest copy

- `visitor_tokens.reusable` (additive): multi-entry passes return to 'active' at check-out
  and re-verify until expiry (stale exit stamp cleared on re-entry); single-use semantics
  byte-identical. UI toggle + tests pin both lifecycles.
- Copy honesty round: QR claims scrubbed everywhere (the feature was removed in the Unified
  Pass round — landing/SEO/Atrium bands/FAQ now claim only code + pass ID); the FALSE
  "every action syncs back offline" claim replaced with the real behaviour (100-pass read
  cache, fails safe, stamps need a connection); VMS_GATEHOUSE_SOPS stale facts fixed
  (30-day trial, ₦7,500 self-serve, crypto-secure codes, retention purge, offline reality);
  test-pinned disclosures (brief setup review / up to 50 units / ₦7,500 / 30-day trial) all
  preserved. docs/SENTRY_ACCESS.md documents standalone vs add-on, the journey, the
  integration contract (headers/HMAC/timestamp/eventId/rate limits) and the honesty ledger.
- .env.example: SENTRY_SYNC_WEBHOOK_SECRET documented as the legacy fallback only.

### Verification (all green)

- `npx tsc -p convex --noEmit` 0 · `tsc --noEmit` (root) 0 · eslint 0 errors, UI-primitives
  ratchet held at 2121 · `npm run build` success (32.9s) · identity audit PASSED ·
  vitest 6,821 passed / 0 failed (+37 new tests in 2 files; roundSentry fixture updated for
  the H-3 contract). Pre-existing failures: NONE.
- Deferred (documented, not claimed): offline check-in/out sync-back queue, QR passes,
  Sentry-brand PWA manifest, automated monthly re-charge, NDPA per-subject erasure endpoint.

## 2026-12-19 — Skills Upgrade Phase 0 (read-only diagnostic + golden fixtures)

Builder prompt (skills upgrade, baseline a6c9272) Phase 0 executed against main
@ 35b6c2de. Baseline integrity: a6c92728 is an ancestor of HEAD; the skills layer the
upgrade will touch (src/agent-system/*, ai/skills/*, convex/knowledgeSystem.ts,
src/services/geminiService.ts, qcProfiles, drafting, tenancyNoticePeriods,
courtModeUtils, placeholderRegistry, tests/agent-system, nigerian-litigation-drafting)
is byte-identical to the stated baseline EXCEPT convex/skillDirectory.ts (+128 lines:
the additive `getSkillUsage` read model landed with the approved 2026-12-19
Agents & Knowledge round). No baseline substitution was made.

Added (the only Phase 0 file changes, per D1/§9.4):
- tests/agent-system/fixtures/skillActivation.golden.json — 54 fixtures: G1–G41 (§8.3)
  + N1–N13 (§8.4, IDs assigned and phases documented in-file; G41's conditional
  tenancy_compliance expectation is carried as softMatch, reported never gating).
- scripts/skill-probe.ts — runs the REAL stack (inferTaskTypeFromText +
  matchSkills + registry bindings from findAgentSpec), prints per fixture the
  inferred task type(s), matched skills, matcher rejections with reasons, boundary
  rejections (product/binding/status, never counted as activation failures) and
  PASS/FAIL/PENDING per the §8.5 phase rule; exit 1 on any FAIL with phase <= --phase N
  (default 99). Feature-detects inferTaskTypesFromText so the same file runs at
  baseline and after Phase 1.
- docs/skills-upgrade/DEFERRED.md — DEF-001..DEF-004 created (document_qa status gate
  vs G11; dual category vocabularies with no per-AST-type QC profile; no ARIA-only
  tool gate for the Phase 5 tenancy tool; Lagos-only encoded tenancy statutes).

Baseline recorded for Phase 5 comparison: full vitest 6,870 passed / 1 skipped (358 files);
tsc --noEmit 0 errors. Gates at baseline: test:agent-system 85/0; check:agent-system
75/0 (builder prompt said 74 — the actual committed baseline is 75); skillDrivenRound 9/9;
design tokens green (roundedXl=74); UI-primitives ratchet held (2121). Probe: 54 pending
at --phase 0 (Today column reproduced — G1/G3/G6/G10 nothing matched, G9/G12/G15/G23/G26/G27
false-positive pleading_drafting via the 'motion' trigger, G11 boundary-blocked,
G21/G35/G36/N12 portfolio questions match nothing); with everything mandatory (default):
31 FAIL. D2 today: aloa block 1,569 chars, aria block 702 chars (matches §4.2's figures).

No production behaviour changed. Commit: Phase 0 of the skills-upgrade series.
## 2026-12-20 — Sentry Access LIVE on production (owner: "I WANT IT LIVE ON PRODUCTION") + Vega/Komplete wireframe folder icons (owner spec)

### Production promotion — Sentry Access independence is now LIVE

- Promote run **50535671799** (Deploy to Production, blank sha = latest main `35b6c2dea6…` =
  the sentry-access-standalone merge + VEGA Chunks 1–2 + agents/workspace/editor rounds):
  **success** — full quality gate green on the promoted commit, then Vercel prod + Convex
  prod + Cloudflare mirror inside the pipeline.
- Direct post-promote probes (standing protocol — never trust the deploy step):
  `practice-pro-vega.vercel.app/version.json` → **sha 35b6c2de, healthy**. Convex production
  backend (`gregarious-malamute-537`) answered live calls to the Sentry Access surface:
  `sentryPortal:getSentryEstateSettingsAdmin` and `sentryPortal:getEstateGateLogs` both
  returned their CURRENT argument validators (ArgumentValidationError with the hardened
  `firmId`/`portalToken` shapes) — the functions are deployed and live, not 404s.
- Known pre-existing issue, NOT from this round: the Cloudflare mirror still serves an older
  sha (stale across several promotes, already flagged for its own remediation round). Vercel
  + Convex remain the verified production targets.

### Vega/Komplete — minimal wireframe folder icons (owner spec + reference image)

- Owner complaint: the current folder icons look "tacky"; the wireframe reference's
  "natural, proportionally balanced" outline is the target (flat outline only — no
  gradients, no drop shadows, no inner shading, no extra flap/sheet lines).
- `LargeFolderIcon` (constants.tsx — THE canonical folder icon; `FolderIcon`/`FoldersIcon`
  alias to it, so every Documents surface updates in one place): replaced the Heroicons
  path (thin strokeWidth 1, stray bottom bar `M8.25 21h8.25`) with ONE continuous outline —
  compact top-left tab (~35% width, small shoulder curves) meeting a slightly rounded body
  (r≈2) on the 24×24 grid, uniform **1.5** stroke, round caps/joins, `stroke="currentColor"`
  `fill="none"`. No fills/gradients/inner lines. Renders crisp at 16/20/28/48px (preview
  verified light + dark, amber/slate/sky).
- Colour continues to ride the EXISTING semantic tokens via `FOLDER_ICON_COLORS`
  (amber-600 matter per the design-token spec, slate-400 general/unassigned, sky-500
  custom) — unchanged classes; the icon shape is the change, not the palette.
- FolderCard dropped the filled icon-in-tile chip (`FOLDER_TILES` deleted) so the flat
  outline carries its token colour directly — the wireframe reference shows the icon on the
  card with no chip behind it.
- Truncation/spacing hygiene verified in place on every folder surface: list rows
  (`flex-1 min-w-0`, `line-clamp-2 break-words`), search-match rows, Move-dialog rows
  (`flex-1 min-w-0 truncate`), breadcrumbs; icons all `flex-shrink-0`. No clipping.
- TenantPortal `FolderOpenIcon` (Atrium resident portal) deliberately untouched — out of the
  stated Vega/Komplete scope.

### Verification (all green)

- eslint clean on both touched files · design-token gate held (roundedXl 74/74, textPx
  72/72, gray zero-tolerance) · UI-primitives ratchet held at 2121 · vitest **6,870 passed /
  0 failed** · `npm run build` success. Pre-existing failures: NONE.
- Promote run **50536438745 FAILED fast at checkout**: "a branch or tag with the name could
  not be found" — root cause: the dispatch was given a FABRICATED full sha (abbreviated
  `56fbe61a` + the tail of the PREVIOUS commit pasted on). The worklog's earlier
  short-sha pitfall has a second face: never CONSTRUCT a sha — always take
  `git rev-parse HEAD` verbatim. Re-dispatched with the real `56fbe61a3028…`.

### Promotion of the icon commit — LIVE

- Promote run **50536617711** (Deploy to Production, pinned `sha=56fbe61a3028…`): **success** —
  quality gate green on the pinned commit, Vercel prod + Convex prod deployed. Direct probe:
  `practice-pro-vega.vercel.app/version.json` → **sha 56fbe61a, healthy** (stable since
  20:39:41Z). Convex surface unchanged by this commit (no convex/ files touched); the
  Sentry Access functions verified live in the promote-#1 probes remain the deployed state.
- Post-round note: origin/main moved mid-round (owner's parallel skills Phase 0 commit
  e1d2e462); the worklog entry was rebased on top (fa07221b) — no conflicts beyond this file,
  both entries kept in chronological order.

## 2026-12-20 — Skills Upgrade Phase 1 (matching engine): multi-label task inference + activation upgrades

Owner go ("start phase 1 (matching engine)") after the Phase 0 review (baseline decision: proceed from
current main; D3: the live drafting protocol's single [DATE] and its QC pin stay untouched — addendum
fallback rule not adopted). Baseline re-verified at kickoff: origin/main had moved 1229365c → 28e7a08c
(two CI version commits, zero skills-layer files); Phase 1 ran from 28e7a08c.

Matching engine (src/agent-system/skillCatalogue.ts, the only engine file):
- NEW inferTaskTypesFromText — multi-label task-type inference over the SAME TASK_TYPE_SIGNALS, evaluated
  exhaustively in the same deterministic priority order (no new router, no model call).
  inferTaskTypeFromText is unchanged and remains the priority head of the set. A legal prompt routinely
  carries two intents ("draft the statement of defence and identify the issues arising from the
  evidence"), which the first-match-wins single label loses.
- matchSkills takes the full set (input.taskTypes) alongside the single legacy label; the effective set is
  the UNION of both, so every existing single-label caller behaves exactly as before. A skill activates
  when ANY of its declared task types intersects the set. An empty effective set keeps the Phase 0 edge
  (skills declaring task types never match nothing-inferred).
- citation_check signal learns "cited" ("Verify the cases I cited" was misread as document_production
  via the noun "draft").
- Activation triggers (specs v1 → v2 with changelog, SKILL.md copies regenerated through
  renderSkillMarkdown): court_rules_compliance + 'statute barred' (limitation questions),
  authority_verification + 'citations'/'authorities' (plural review prompts), pleading_drafting +
  'statement of defence'. Additions appended AFTER the existing entries so the always-present catalogue
  block (first-5 triggers shown) is byte-identical: D2 sizes unchanged (aloa 1,569 / aria 702 chars).

Production wiring (convex/knowledgeSystem.ts getSkillContext): the matcher now receives the multi-label
set inferred from the same PII-stripped topicHint; the single label stays for explicitly-passed callers;
no hint and no taskType → empty effective set = pre-Phase-1 behaviour. AloaChat untouched (its pinned
call shape is unchanged). Boundary rejections (product/binding/status) unchanged — document_qa
(experimental) still never loads in chat.

Probe (54 golden fixtures):
- --phase 1 (the Phase 1 exit run): 9 pass / 1 fail / 44 pending — G1 G2 G3 G4 G5 G6 G7 G10 N1 PASS.
  The single FAIL is G11, whose mustMatch document_qa is boundary-blocked (status_not_allowed) exactly
  as recorded in DEF-001: promotion to `tested` is a FOUNDER decision after the Phase 3 evals — builder
  work does not include it, and was deliberately not taken here. G11's failure is the register's
  documented state, not a regression.
- Full mandatory run (default): 28 pass / 26 fail (Phase 0: 23/31). The 26 remaining failures are
  exactly the forward-looking set — Phase 3 trigger gaps (G18/G19/G20), Phase 4 catalogue skills
  (written_address, motions_and_applications, contract_review, judgment_enforcement, legal_research,
  portfolio_intelligence incl. G21/G22/G35/G36), and DEF-001's G11. Zero regressions: every fixture that
  passed at Phase 0 still passes, and G12/G16 now pass ahead of their phases.

Gates: test:agent-system 90/90 (85 baseline + 5 new Phase 1 pins: multi-label order, set-based gating,
the G1/G6/G3/G10 golden shapes, the empty-set edge; the skillVersionsOf pin evolved to
authority_verification v2) · check:agent-system 75/75 · root tsc 0 · convex tsc 0 · eslint 0 +
ui-primitives ratchet held + writer allowlists green · design-token gate green (roundedXl 74/74,
textPx 72/72) · vitest 357 files / 6,870 passed / 1 skipped. No Convex schema change; the seeded rows
for the three edited skills pick up version/changelog/triggers on the next seedSkillDirectory run
(idempotent by skillKey).

## 2026-12-20 — Skills Upgrade Phase 2 (eval harness): the honesty-contract layer the lifecycle gates hang on

Owner go ("GO AHEAD WITH PHASE 2"). Scope note recorded honestly: the builder prompt's §8 fixture
set assigns NO fixtures to Phase 2 (in-file phases are 1/3/4/5 only), and the Phase 1 evidence
assigns every remaining probe failure to Phase 3 (G18–G20 trigger gaps + N13 + document_qa evals
per DEF-001), Phase 4 (six catalogue skills) or Phase 5 (tenancy tool). Phase 2 is therefore the
infrastructure phase the programme structurally needs first: the eval harness three existing
artifacts already demand — skillCatalogue.test.ts:51 ("cannot be approved before the eval harness
exists"), DEF-001 ("Phase 3 adds document_qa's evals" — evals need a harness to run on), and the
architecture audit's Phase 6 file list (scripts/skill-eval.ts + per-skill eval specs). Layering is
non-overlapping by design: probe = activation, agent-system-eval = QC-profile drafts,
skill-eval = per-skill honesty contracts + asset existence + lifecycle gates.

Added (infrastructure only — zero catalogue, schema or production behaviour changes):
- src/agent-system/skillEval.ts — pure, dependency-free eval engine (parameterised, no imports,
  same constraint as skillCatalogue.ts). E1 tool existence (real chat declarations) · E2 folder
  keys (A–F taxonomy) · E3 QC profile ∈ the six real categories or null · E4 honesty anchors
  (each skill's contract — engine-first, disclosure ceilings, [BRACKETED PLACEHOLDERS], single
  [DATE] jurat rule, server-side visibility, review requirements — must stay present; an edit
  that deletes a contract fails the eval) · E5 forbidden claims (guarantees, 100%, zero-risk,
  never-fails, always-current + per-skill patterns like national-coverage) · E6 binding coverage
  (production-status skills must be agent-reachable) · E7 lifecycle gates (tested/approved
  require coverage; approved additionally requires zero open findings and zero open
  register-backed defects).
- SKILL_EVAL_SPECS: eval specs for ALL SEVEN tested skills. document_qa deliberately uncovered —
  DEF-001: its evals are Phase 3 and promotion is a FOUNDER decision; the exclusion is itself
  test-pinned.
- DEF-004 carried honestly: tenancy_compliance's "36-state list" sentence (the engine encodes
  Lagos only) is a forbidden-claim pattern paired with a register-backed deferral — reported on
  EVERY run, never gating, closes with the Phase 5 rewrite. Deferral pairing is exact-pattern:
  an unrelated deferral can never mask a different claim (test-pinned).
- scripts/skill-eval.ts — the runner (--json supported; exit 1 on mandatory failures; prints the
  deferral register pointer), npm script `eval:skills`.
- tests/agent-system/skillEval.test.ts — 11 pins: coverage/exclusion, spec hygiene, real-env
  green run, asset existence, anchor-deletion + guarantee-injection must fail, deferrals-cannot-
  mask, E7 coverage gate, approvalBlockers (approved ⊢ coverage + zero open + zero deferrals).
- skillCatalogue.test.ts lifecycle pin evolved: the message now cites the REAL harness
  (src/agent-system/skillEval.ts) instead of "before the eval harness exists".

Probe: UNCHANGED at the Phase 1 state (28 pass / 26 fail; --phase 2 exit 1 solely via G11 =
DEF-001 boundary, founder-gated). D2 sizes unchanged (aloa 1,569 / aria 702) — the catalogue was
not touched in this phase, exactly as an infrastructure phase should.

Gates: test:agent-system 101/101 (90 + 11 new Phase 2 pins) · check:agent-system 75/75 ·
eval:skills green (new gate) · eval:agent-system green · root tsc 0 · convex tsc 0 · eslint 0 on
touched files · writer allowlists green · design-token gate green · ui-primitives ratchet 2121 ·
vitest 357 files / 6,870 passed / 1 skipped (baseline exact, zero regressions).

## 2026-12-20 — Sentry standalone productisation: Phase 0 discovery & audit (read-only, STOP gate)

Owner supplied the Sentry productisation brief (standalone + Atrium-integrated modes, four-tier
pricing ₦19,500/₦39,500/₦79,500/custom, landing/conversion, subscription lifecycle) and said
"consider the prompt … and get started with it now". Phase 0 of that brief is a READ-ONLY audit
with an explicit STOP before implementation — honoured: the only file added is the audit
(docs/audits/2026-12-20-sentry-standalone-productisation-audit.md); zero production changes.

Method: three parallel deep passes (frontend surface, Convex backend + security, commercial
layer), then re-verification of the prior independence round's claims (H-1..H-8, S-1, S-2) —
ALL VERIFIED in code, nothing drifted. Audit highlights (full evidence in the doc):
- The ENGINE is standalone-clean (sentryStandalone import-graph landmark still holds);
  createSentryEstate, roster, passes, gate, reports all run on Sentry-owned entry points.
- The blockers are IDENTITY/SURFACE/COMMERCIAL: no `sentry` product vocabulary ('sentry'
  aliases to 'atrium' at entitlements.ts:56); signup creates a product-atrium workspace;
  admin surfaces render only inside the Atrium shell; landing CTAs are all enquiry-drawer;
  three conflicting purchase stories (₦90,000/yr founder-review paywall vs contact-founder
  toast vs shipped self-serve ₦7,500).
- Two user-visible landing defects: the hero still claims QR passes (removed feature;
  the guarding test false-positives off a comment in the WRONG file) and "No self-service
  subscription yet" (stale — self-serve Paystack path is shipped and tested).
- Commercial layer: entitlement is add-on-shaped, not plan-shaped; the published "up to 50
  units" limit is enforced NOWHERE; plan-payment activation lacks server-side amount-vs-plan
  validation (must fix before tiers exist or activation is spoofable); no precedence model
  plan-vs-addon (double-billing vector); no renewal automation for the add-on.
- Offline: verified honestly narrow (100-pass READ cache on /gatehouse only, fails safe,
  expiry honored; no sync-back server-side at all; /sentry verifier has no offline mode).
- Capability matrix (20 rows, the brief's 6-way classification), Atrium dependency map
  (the brief's eight questions), feature-to-plan matrix, missing-functionality list,
  additive-first architecture proposals S-ARCH-1..8, unit-economics skeleton (all cost
  drivers UNKNOWN until measured — no invented figures), decision register S-DEC-1..9.

STOP recorded: Phase 1 does not start until the founder approves the audit (brief §14).

## 2026-12-20 — Skills Upgrade Phase 3 (trigger upgrades + document_qa evals): G16–G20 face closed, promotion still founder-gated

Owner go ("do all the work", Phase 3 named in the standing next-steps note: trigger upgrades
G16–G20 + document_qa evals on the Phase 2 harness). Scope held exactly: G16/G17 already
passed at Phase 1, so the Phase 3 face was G18/G19/G20 + N13's structural boundary +
DEF-001's document_qa evals. The document_qa PROMOTION was NOT taken — that stays a founder
decision (DEF-001), and the skill is untouched at `experimental`.

Trigger upgrades (specs v2/v3 with changelog, SKILL.md copies regenerated via
renderSkillMarkdown; additions appended AFTER the existing entries so the always-present
block's first-5 triggers stay byte-identical):
- matter_intelligence v2: triggers + 'next date', 'holding brief', 'diary' (G18
  "What is the next date in this matter, and have we been holding brief?" and G19 "Show me
  my diary and the Firm diary for this week." now activate it; task types unchanged — both
  prompts infer general_question, which the skill already declares).
- court_rules_compliance v3: triggers + 'ready to file' (G20 "Check whether this process is
  ready to file." activates it; legal_opinion stays un-matched on that prompt).
- matter_intelligence product 'all' → 'vega' AND the ARIA registry binding drops it
  (registry.ts aria.skills = ['tenancy_compliance', 'document_qa']): the N13 boundary is now
  STRUCTURAL — "Which tenants are in arrears and what is my occupancy rate?" on ARIA cannot
  reach the skill (product_mismatch), instead of passing accidentally via no_trigger_match.
  Firm-record matter questions are a vega concept; Atrium's portfolio answers arrive with
  portfolio_intelligence in Phase 4. getSkillContext inherits both gates (binding list +
  product filter), so ARIA chats cannot load the skill's procedures. No schema change; the
  seeded rows pick up v2/v3 + triggers on the next idempotent seedSkillDirectory run.

document_qa evals (DEF-001, on the Phase 2 harness — infrastructure was the point of Phase 2):
- SKILL_EVAL_SPECS now covers document_qa: five honesty anchors pinned (category-specific
  QC profiles, critical-findings-block-finalisation, "model-level best effort, not the
  engine's verdict", "Never claim a quality score the engine did not compute", scores only
  from real evaluation rows) + two forbidden claims (a "runs on all live drafts" full-coverage
  claim; an asserted numeric quality score). eval:skills 8/8 green; DEF-004 stays the only
  open deferral (reported every run, never gating).
- The skill's STATUS did not move: G11 still fails exactly as the register records
  (status_not_allowed), and the coverage test now pins BOTH halves honestly — evals exist,
  status stays `experimental` until the founder promotes. Register row DEF-001 updated with
  the Phase 3 note; Status remains Open, Owner remains Founder.

New pins: skillCatalogue.test.ts +5 (G18/G19/G20 golden shapes, the vega-only/ARIA-unbound
boundary, first-5 trigger byte-stability + budget) · skillEval.test.ts +3 (deleting the
engine-scope disclosure fails E4; a full-live-path QC claim and an asserted score each fail
E5) and the coverage test evolved to the covered-but-experimental reality. The runner header
now prints the eval-spec count dynamically (8).

Probe (54 golden fixtures): full mandatory run 31 pass / 23 fail (Phase 1: 28/26). The 23
remaining failures are exactly the forward-looking set — Phase 4 catalogue skills
(written_address, motions_and_applications, contract_review, judgment_enforcement,
legal_research, portfolio_intelligence incl. G21/G22/G35/G36), Phase 5 (G40), and DEF-001's
G11. --phase 3 exit run: 1 gate failure, solely G11 = the register's documented state. Zero
regressions: every fixture that passed at Phase 1 still passes. D2 evidence: aloa block
byte-identical at 1,569 chars; aria block 702 → 476 chars (matter_intelligence left the
ARIA block — the intended Phase 3 change, not drift).

Gates: test:agent-system 109/109 (101 + 8 new Phase 3 pins) · check:agent-system 75/75 ·
eval:skills green · eval:agent-system green · root tsc 0 · convex tsc 0 · eslint 0 on touched
files · writer allowlists green · design-token gate green (roundedXl 74/74, textPx 72/72,
gray zero-tolerance) · vitest 357 files / 6,870 passed / 1 skipped (baseline exact, zero
regressions). document_qa promotion remains OPEN for the founder after reviewing these evals
and the probe state.

## 2026-12-20 — Sentry standalone productisation Phase 1 (standalone architecture): vocabulary, journey, extraction, brand — STOP at evidence

Founder approved the Phase 0 audit (S-DEC-1: Phase 1 only — standalone identity/vocabulary,
signup/onboarding, admin extraction, Sentry brand record/assets — and halt for evidence review;
S-DEC-2..9 answered). Scope held exactly. No pricing was published (S-DEC-2), no annual claims
(S-DEC-5), no NDPA statements (S-DEC-7), no landing redesign (Phase 4), no QR-copy edits (Phase 4).

### S-ARCH-1 — the `sentry` product value, end-to-end

Both sentry→atrium aliases are GONE (src/utils/entitlements.ts, src/contexts/ProductContext.tsx):
'sentry' now resolves to ITSELF and is stored verbatim on users.product and firms.product.
Server-side: signup normalization accepts 'sentry' (convex/myFunctions.ts startSignupLogic —
with the existing-product reuse and the PRODUCT_MISMATCH guard knowing the name), and createFirm's
validator accepts the literal. Legacy rows that already store 'sentry' keep every surface they had
under the alias: isPropertyCapableProduct/isPropertyFirm include 'sentry' explicitly — removing the
alias must never strip a live estate admin's nav. isLegalCapableProduct stays false for sentry.
ProductContext gains isSentry (hasPropertyFeatures = atrium ∪ unified ∪ sentry); LockScreen and
PwaInstallPrompt name the product honestly ("Sentry"). AuthContext's signup signature accepts the
value through to the backend.

### Signup → organisation → facility journey (no Atrium workspace)

- Hub chooser: a third product card — "Sentry · Security & Access" (gatehouse-dark glow; Vega and
  Atrium cards byte-unchanged; Komplete stays intentionally absent per the 2026-11-25 rule).
- Auth surfaces: a fourth auth theme ('sentry' — the Gatehouse register: slate-950 chrome, white
  card, slate-900 accents, SentryMark) whose header says "Create your Sentry ORGANISATION"
  (orgNoun; vega/atrium still render "workspace" exactly as before). The verification email carries
  the Gatehouse identity (PRODUCT_BRANDING.sentry).
- SentryOnboarding (NEW src/components/sentry/SentryOnboarding.tsx): App routes firm-less
  sentry-product users HERE instead of the 6-step workspace wizard. Two steps only:
  organisation (createFirm product 'sentry', Core + trial=true, via the SHARED data layer with its
  30s-timeout affordances) → facility (the REAL createSentryEstate mutation the in-workspace panel
  uses). Shares the wizard-in-progress sessionStorage flag so the refreshUser race keeps the
  journey mounted exactly like the generic wizard. Completes to /sentry/admin — never '/'.

### Entitlement: the proven trial machinery, zero gate changes (S-DEC-4)

createFirm with product 'sentry' inserts the firm with vmsEnabled: true + subscriptionAddons.vms =
the EXACT 30-day trial blob startVmsAddonTrial writes ('trial', trialStartsAt/trialEndsAt, plus
source: 'standalone-signup'). assertVmsEntitlementCore is UNTOUCHED: sentry is not legal-only, the
capability flag passes, the add-on gate passes on the active trial, and expiry flows through the
existing VMS_TRIAL_EXPIRED path. No product-scope bypass arm was added. The one bypass DOOR is
shut: fixProductMode's valid-target list no longer contains 'sentry' (it was accepted there before)
— the Settings product switcher must never be able to mint the standalone entitlement; only the
signup path can. Stored caps and WhatsApp depth follow the property table for sentry (estates are
'properties' rows — createSentryEstate writes them). No schema change.

### Standalone admin extraction (/sentry/admin)

SentryAdminSurface (NEW src/components/sentry/SentryAdminSurface.tsx): the Sentry estate admin OUTSIDE
the Atrium workspace shell — Gatehouse-dark header with SentryMark + the organisation name
(getFirmBasicInfo, session-scoped), a "Gatehouse portal" link to /sentry, sign-out — composing the
four REUSED workspace panels (SentryCsoPanel, GatehouseAccountsPanel, StaffPassesPanel,
SentryReportsPanel — imported, never copied) in four sections, behind the SAME VmsAccessGate
(now exported from SecurityAccessView for exactly this reuse; server enforcement unchanged).
Route wiring in App.tsx: firm-session required, deliberately NOT in publicPaths — an anonymous
visitor is redirected to the landing page and never sees the shell.

### Brand record + assets (the Gatehouse identity)

scripts/generate-sentry-brand-assets.py generates THE GATEHOUSE mark (lintel, two pillars, and the
visitor between them — the company logo's flat-block formula, whites 100/80/60% premixed toward
the gatehouse dark #0B1220) from one 48-unit geometry into public/brand/sentry/{favicon.svg,
favicon-48.png, apple-touch-icon.png} + public/assets/landing/og-sentry.png (2400×1260, the same
card register as og-atrium.png). SentryMark ships in ProductMarks.tsx mirroring the asset hex.
The generator's sentry entry now carries the real favicon/OG fields and visitormanagement.html was
regenerated through scripts/generate-product-pages.cjs — the shell carries the product favicon
block + og-sentry.png; its COPY is byte-unchanged (the QR-claim defect stays the Phase 4 fix it
was ruled to be). The useSiteChrome passthrough is retired: /visitormanagement now swaps to the
Sentry identity at runtime like /vega and /atrium, and PRODUCT_BRANDS.sentry feeds the in-app
document identity for standalone organisations.

### Component tests FIRST (founder guardrail)

tests/preview/sentryStandaloneRender.test.tsx renders BOTH new surfaces (contexts + convex/react
mocked, the four panels stubbed): the admin chrome (org name, sections, portal link, no workspace
chrome; the real VmsAccessGate served entitled) and the onboarding step 1 (Sentry branding, honest
30-day/no-card copy, never the workspace-wizard copy). tests/unit/sentryProductisation.test.ts pins
the contract: vocabulary end-to-end, the trial-blob insert shapes, fixProductMode's shut door, the
UNTOUCHED VMS gates, route guards (/sentry/admin absent from publicPaths), panel reuse + gate
export, brand-record asset paths, asset existence, and mark/SVG hex parity. Updated pins:
signupProduct (sentry maps to itself; display metadata ×4), entitlements (sentry→sentry,
property-capable, retainer matrix label), vegaSignupFlow (the AuthHeader noun parameterisation —
vega/atrium still render "workspace").

Gates: root tsc 0 · convex tsc 0 · eslint 0 on all touched files · vitest 359 files / 6,896 passed /
1 skipped (6,870 baseline + 26 new, zero regressions) · test:agent-system 109/109 ·
check:agent-system 75/75 · eval:skills green · design-token gate green (roundedXl 74/74, textPx
72/72, gray zero-tolerance) · all five writer allowlists green · npm run build success. Evidence
report with exact commands/outputs/hashes: docs/audits/2026-12-20-sentry-phase1-evidence.md.

**STOP recorded (S-DEC-1): Phase 1 evidence awaits founder review before Phase 2 (functional
completion) starts.**

## 2026-12-20 — Sentry Phase 2 (functional completion) + DraftPro in-tab & actionable Compare pane

### Sentry Phase 2 — functional completion (audit §14-PH2, STOP gate)

Two workstreams landed in one tree; both are gated green and both stop at evidence reports.

**Sentry Phase 2.** Standalone host/resident/authorised-person directory (`convex/sentryDirectory.ts`:
`listSentryHosts` / `upsertSentryHost` / `setSentryHostStatus` + pure filters; `SentryHostDirectoryPanel` on
`/sentry/admin`) decoupled from the Atrium tenant portal and reusing the tenancy roster. Admin-authored
authorisation + walk-in: `issueVisitorPass` (H-1 estate binding, active-host/suspended-unit guards, phone
validation, mint throttle) and `recordWalkInVisitor` (station/portal session only, `WALK_IN_DISABLED` when the
estate policy is off) both feed the ONE shared mint (`mintVisitorPass`) and the unchanged verify → check-in →
check-out path; `setSentryWalkInPolicy` flips the estate policy; `SentryVerifier` auto-verifies via `prefillCode`.
Gates as objects (S-DEC-3 station-count semantics): a `gatehouse_accounts` row IS the access point;
`SENTRY_LIMITS` + `sentryCapacityForPlan` in `convex/tierLimits.ts`; `assertCreationAllowed(..., additional)`
branches to `assertSentryCreationAllowed` for standalone firms with codes ESTATES / GATES (active stations;
revocation frees a slot) / STAFF_ACCOUNTS / UNITS (new roster rows). Creation-only, Atrium branches untouched.
Two defects fixed in review: `additional=0` re-import no longer consumes a unit slot; phone search strips digits
on both sides. Evidence: docs/audits/2026-12-20-sentry-phase2-evidence.md — **STOP, Phase 3 awaits approval.**

**DraftPro in-tab (Modern Workspace) + actionable Compare pane.** DraftPro is now a workspace app
(`appRegistry`: `id: 'draftpro'`, `view: 'editor'`; `appForView('editor')`), so `openDraftProNewTab` — the single
launch path — hands the draft to the registered tab host (`workspaceTabHost.ts`) and it opens as a tab in the
existing strip: no `window.open`, no second tab manager, no duplicate tabs (the `draftpro:root` key upserts).
The editor renders INSIDE the Modern shell (the full-screen early-return now applies to Classic only).
`WordProcessor` reads `ctx.draftKey` so an in-app tab resolves the same session the URL route would.
Classic never spawns a window silently: `DraftProLaunchNotice` offers **Switch to Modern Workspace** (opens the
draft as a tab; the mode swap does not remount the content node) or an explicit **Open in Separate Window**
(`openDraftProSeparateWindow`). The direct `window.open` sites were routed/guarded: DocumentList (DOCX edit +
DraftPro pill) and AloaChat action cards; the in-editor "open in new tab" affordance hides when the draft is
already a workspace tab. Unsaved-work protection: `setWorkspaceTabDirty('draftpro:root', !isSaved)` in
DraftProEditor; `useWorkspaceTabs` gained `requestCloseConfirmation` and guards `closeTab` / `closeOthers` /
`closeToRight`, and `activateTab` guards switching away — all through the ONE existing `useConfirm` dialog
(no second warning system). Compare pane: the passive empty state is now three working actions — **Select from
Open Tabs** (document tabs only, excludes the main document, deduped), **Browse / Search Documents** (the SAME
firm-scoped `getFirmData` repository, same-matter first, newest filed first; no new query, no new permission
surface), **Upload Comparison File** (PDF/DOCX only, 10 MB cap, type/size validation, local object URL labelled
"Temporary file — not saved to the repository", nothing written to the document repository). Documents now
render in the pane (PdfViewer / DocxPreview / image / generated HTML via the exported `FileViewer` +
`useResolvedFileUrl`), Replace/Clear are in the footer, and the pane is a drop target for the existing tab DnD
(payload = tab key) so the "Drag a tab here or pick a document." hint is true. Non-document records keep the
original summary rendering; `SplitViewPane` stays presentational (the shell owns the compare target).

Gates: `npx tsc --noEmit` 0 · `npx tsc --noEmit -p convex` 0 · eslint 0 on every changed file · `npx vitest run`
**364 files passed / 7,006 passed / 1 skipped / 0 failed** · `test:agent-system` 109/109 · `check:agent-system`
75/75 · design tokens green (roundedXl 74/74, textPx 72/72, gray zero-tolerance) · ui-primitives ratchet HELD at
2121/2121 (two new raw buttons avoided; one Signup text button migrated to `Button`) · all five writer allowlists
green · `npm run build` success (28.99 s). New pins: `tests/unit/draftProInTab.test.ts` (7) and the evolved
`modernWorkspaceRender` empty-state contract; `appRegistry` pin updated for the editor→DraftPro mapping.

**STOP (Sentry Phase 2) — Phase 3 awaits founder approval.**

## 2026-12-20 — Engineering backlog recovery audit (read-only, STOP at the register)

Founder approved **Sentry Phase 3** (subscription & entitlements) in this session; the approval is now recorded
here and in `docs/audits/2026-12-20-backlog-recovery-audit.md`, which carries the consolidated unfinished-work
register (22 rows: COMPLETE / PARTIALLY COMPLETE / AWAITING FOUNDER APPROVAL / BLOCKED / NOT STARTED / NEEDS
VERIFICATION), the phase matrix, the approval list, the prioritised roadmap and the execution sequence.

Findings that matter: Skills probe is 31 pass / 23 fail — the fails are the unbuilt Phase 4 skills plus G11
(DEF-001, founder promotion decision); Phase 4 (six catalogue skills) and Phase 5 (tenancy tool, DEF-003/DEF-004
HIGH legal risk) are not started and have no recorded authorisation gate. Sentry P0/P1/P2 are complete with
evidence; P3 is approved and not started; P4 (QR claim, no-self-service copy, S-DEC-9 paywall copy) and P5
(S-DEC-6 live global webhook fallback at `convex/sentryExternalSync.ts:309`, S-DEC-7 NDPA, S-DEC-5) are gated.
Interaction/modal audit P0–P3 and Atrium chunks are complete, but no device acceptance was ever recorded and the
D1–D20 round report was never committed. Atrium rent-optional work is coded but its commit says "NOT promoted —
owner authorization required"; tenancy duplicate repair is dry-run-only and was never run. DraftPro ribbon is
complete (do not restart); in-tab/Compare is code-complete with acceptance tests outstanding. Receipt code fixes
are live but R1–R5 corrections are PROPOSED, not executed. Vite 8 (PR #47) needs compatibility work — do not merge
blindly. Patch-level Dependabot branches are already lockfile-resolved.

Execution order: R1 Sentry Phase 3 → R2 financial corrections (after approval) → R3 Skills P4 → R4 DraftPro/
interaction acceptance → R5 Atrium verification → R6 dependency spike → R7 documentation recovery → R8 Sentry P4/P5.

## 2026-12-20 — Delivery round: Sentry Phase 3, Skills close-3/4/5, acceptance tests, Vite 8 security upgrade

- **Sentry Phase 3 (authorised)**: `convex/sentryTiers.ts` — `SENTRY_TIERS` (Starter/Growth/Pro/Enterprise,
  `published: false`, capacity dimensions incl. the ₦7,500 add-on unit floor); `convex/sentryPlanBilling.ts` —
  plan>add-on>trial>founder precedence, amount-vs-plan validation + plan allow-list, purchase guards
  (no double-billing, no repurchase while active, trial→plan), lifecycle (activate/upgrade/downgrade prospective-
  only/cancel/expire), `getSentryPlanUsage`; `completePaystackPayment` maps to the SENTRY catalogue; direct-API
  bypass tests; usage panel `SentryPlanUsagePanel.tsx` on `/sentry/admin` (query-only, never the catalogue).
- **Skills close-3/4/5**: DEF-001 resolved — `document_qa` promoted `experimental→tested` (founder decision,
  never `approved`); Phase 4 six operational skills (written_address, motions_and_applications, contract_review,
  judgment_enforcement, legal_research, portfolio_intelligence = Atrium estate intelligence only) with evals and
  fixtures; Phase 5 `get_tenancy_notice_period` gated to ARIA via the EXISTING engine-access mapping (DEF-003),
  Lagos-only honest "not encoded — verify" returns (DEF-004); catalogue budget 2600→3600 for the six new entries.
- **Acceptance**: dirty-close unit tests (useWorkspaceTabs), e2e specs (DraftPro tab strip, escape stack, ALOA FAB
  viewport matrix at 1280/834/390).
- **Security**: Vite 5.4.21→**8.4.4** + `@vitejs/plugin-react@6.3.1`. ALL ten standing Dependabot alerts are
  dev-server vulnerabilities in vite/launch-editor/esbuild (critical = GHSA-p4f5-76q4-ffq7, fixed only in ≥6.4.6 —
  no 5.x fix exists). `npm audit`: **0 vulnerabilities**. Spike evidence: build ✓, tsc 0, subset 20/20.
- **Ops**: `.github/workflows/convex-receipt-audit.yml` + `scripts/audit-receipts.mjs` — read-only R1–R5
  duplicate-receipt audit for production, fail-closed without the deploy key, never mutates.
- **Gates**: vitest **367 files / 7,080 passed / 0 failed** · tsc app+convex 0 · eslint 0 · design tokens green ·
  ui-primitives ratchet held 2121/2121 · eval:skills green (six skills `tested`, coverage covered) ·
  test:agent-system 109/109 · check:agent-system 75/75 · `npm run build` success.
- **Deferred to the next round**: overlay D1–D20 round report recovery; Atrium worklog entries
  (82c6b14a/4a3c490e/8ffaebb4/eceab391); live receipt R1–R5 execution (workflow ready — dispatch + prod key);
  tenancy duplicate dry-run dispatch; Sentry Phase 4 (landing/copy) and Phase 5.

## 2026-12-20 — Engineering Intelligence (EII): the first internal-visibility meta-skill (owner: "do it as per your verdict")

The owner's verdict call: worth doing as ONE compact internal meta-skill + evals + an app-builder
prompt contract — NOT the 12-section orchestration framework proposed elsewhere. Implemented
exactly that, inside the existing skill architecture (no new engine, no second registry).

### What EII is

`engineering_intelligence` — a back-end quality/meta capability that deepens a task before
execution: restate outcome vs proposed solution (a deeper version of the task, not a bigger
one), name the professional requirements the request omits, inspect ORIGINAL evidence before
trusting any summary, decide the smallest effective solution, write acceptance criteria BEFORE
implementation, verify with real runs (compilation is not correctness; a commit is not a
deployment), iterate with a stopping condition at genuine blockers, and draft ONE
implementation-ready app-builder prompt grounded in the actual codebase (never fabricated
paths/tests/status). It grants no permissions and never bypasses gates.

### How it hides from users (server-side, four layers)

1. `SkillSpec.visibility?: 'user' | 'internal'` (absent = user) — new additive vocabulary;
   SKILL.md round-trips it (parse defaults to absent for user skills, so the 14 existing
   copies stay byte-identical).
2. `matchSkills` rejects internal skills with a new `internal_only` reason unless the caller
   passes `includeInternal: true` — default FALSE, so every existing caller is protected.
3. User-facing surfaces filter it server-side: `getSkillCatalogue` (chat always-present block)
   and `getSkill` never serve internal rows; `renderSkillCatalogueBlock` double-gates the
   render. `listSkills` (Agent System panel) shows internal rows ONLY to Admin callers via the
   new non-throwing `isAdminUser` probe — the owner's back-end visibility; ordinary firm users
   see no row at all. The per-turn selection (`knowledgeSystem`) passes
   `includeInternal = isAdminUser(...)` — the skill can only ever activate on an Admin's turn.
4. It is bound ONLY to ALOA (regression-pinned), activates only on qualifying task types
   (`engineering_task` / `app_builder_prompt` — new intent signals appended LAST in priority so
   domain intents win), and never on trivial chat (general_question never matches).

### Files

- src/agent-system/skillCatalogue.ts — visibility vocabulary + spec + match/render gates +
  SKILL.md round-trip + two new task-type signals (last-priority).
- src/agent-system/registry.ts — engineering_intelligence bound to aloa.
- src/agent-system/skillEval.ts — EII eval spec: 10 required honesty anchors
  (deeper-not-bigger, original evidence, no fabricated inspection, acceptance criteria first,
  compilation-is-not-correctness, genuine blocker, no-fabrication contract, builder-inspect
  instruction, no-escalation rule, unverified-work-never-complete) + 4 forbidden patterns
  (infallible method, unbounded iteration, authority escalation, scope-expansion licence).
- ai/skills/engineering_intelligence/SKILL.md — the markdown-portable copy (regen script).
- convex/schema.ts — skills.visibility (optional literal union; additive).
- convex/skillDirectory.ts — seed carries visibility; getSkillCatalogue/getSkill/listSkills gates.
- convex/authHelpers.ts — `isAdminUser` non-throwing admin probe.
- convex/knowledgeSystem.ts — rowToSkillSpec carries visibility; per-turn selection gates on admin.
- src/components/settings/AgentSystemPanel.tsx — "Internal — back-end only" chip for Admins.
- tests/agent-system/skillCatalogue.test.ts — count pin updated 14 → 15 (honest comment), budget
  test now asserts the internal skill NEVER renders in the user block, + 6 new EI gate tests
  (ordinary-user rejection with reason internal_only; trivial-chat immunity; admin activation;
  app-builder routing; SKILL.md parity; aloa-only binding).
- tests/agent-system/skillEval.test.ts — EII coverage + meta-contract-bites tests (deleting an
  anchor fails; instructing bypass fails).

### Verification (all green)

- node --test tests/agent-system/: 59 passed (catalogue + eval suites incl. the new gates) ·
  scripts/agent-system-check.ts: 75 passed / 0 failed · scripts/skill-eval.ts: every production
  skill PASS incl. engineering_intelligence · tsc root 0 · tsc -p convex 0 · eslint clean on all
  10 touched files · design-token gate held (roundedXl 74/74, textPx 72/72, gray 0) ·
  UI-primitives ratchet held 2121 · vitest **7,080 passed / 0 failed** · npm run build success.
  Pre-existing failures: NONE.

### Promotion of the EII commit — LIVE (one documented owner step remains)

- Promote run **50573122563** (Deploy to Production, pinned `sha=d19cfe3d00d7…` from
  `git rev-parse HEAD`): **success** — quality gate green, Vercel prod + Convex prod deployed.
- Direct post-promote probes: `version.json` → **sha d19cfe3d, healthy**. Convex production
  (`gregarious-malamute-537`): `skillDirectory:getSkillCatalogue` answers with its current
  validator (live); `skillDirectory:listSkills` correctly rejects an unauthenticated caller
  ("Unauthenticated: a verified session is required") — the visibility gates are live.
- REMAINING OWNER STEP (privileged action, by design): the `skills` table seeds via the
  admin-only `seedSkillDirectory` mutation, triggered from Agent System → seed skills. Until
  the owner clicks it, the 14 existing skills keep serving and `engineering_intelligence`
  stays dormant (the designed graceful degradation — "empty result → chat degrades to
  today's behaviour"). Re-seeding is idempotent and cannot disturb the existing rows.

## 2026-12-20 — Sentry Phase 4 + Phase 5 delivered (commercial website + final readiness)

- **Phase 4 (S-DEC-9)**: catalogue published — `convex/sentryTiers.ts` `published: boolean`, the three self-serve tiers
  published, Enterprise custom; new `src/constants/sentryPlans.ts` is the ONLY price funnel (no figure of its own, no
  annual number — S-DEC-5 pinned). `/visitormanagement` redesigned: hero without the stale QR claim, catalogue-driven
  pricing cards + comparison table (ui/Table primitives), rewritten two-paths band and FAQ, self-serve CTAs
  ("Start 30-day free trial" → Sentry signup, trial already active). New `SentryPlansPanel` on `/sentry/admin`
  ("Plans & billing"): subscribe / paid upgrade / free downgrade / cancel-at-period-end, Paystack inline with
  server-side verification. Paywall copy retired in `SubscriptionSettings` + `SecurityAccessView`: "Approval Required"
  → trial-first self-serve, "Request Activation" demoted to the guided-setup path, and the trial/expired "Subscribe"
  now runs a real purchase instead of an email dead end. Add-on price truth fixed (catalogue bills MONTHLY: primary
  ₦7,500/mo, ₦90,000/yr is the derived equivalent, not an annual plan).
- **Phase 5 (S-DEC-6, S-DEC-7)**: global webhook-secret fallback RETIRED — inbound requires the estate header + a
  provisioned estate secret (400/503 fail-closed), outbound skips + audits `skipped_no_estate_secret`; schema comment
  updated. Cross-tenant isolation battery (`sentryPhase5Isolation.test.ts`) + a tenancy contract scan over every
  public Sentry function. Subject-level erasure/export built (`convex/sentryPrivacy.ts` + `sentry_erasure_requests` +
  `subjectErasedAt`): export, request (SHA-256 of the canonical contact — never the PII), apply (PII removed, passes
  revoked, gate-log facts kept, audit metadata redacted, hash-guarded against erasing the wrong person), refuse with a
  recorded retention hold; UI `SentryPrivacyPanel` → "Data requests".
- **Financial integrity fix (found while wiring the purchase panel)**: `changeSentryPlan` handed out a FREE upgrade —
  closed. The free control refuses upgrades; the paid door performs them (verified amount vs the higher catalogue
  price, previousPlan recorded, paid time kept); downgrades stay free via the change control.
- **Build/routing fix**: `visitormanagement.html` was never a rollup input, so `/visitormanagement.html` never reached
  `dist/` and the Vercel rewrite could only fall through to the generic SPA shell (Sentry title/OG never served to a
  crawler). Added as an input; `dist/visitormanagement.html` verified with the Sentry title/OG.
- **Acceptance (Phase 5)**: Playwright against the BUILT dist (vite preview) at 390×844, 768×1024, 1280×900 — 0 px
  horizontal overflow on every viewport, 4 pricing headings, "₦19,500 / month" painted, 9 comparison rows, no QR
  claim, no stale copy, 0 console/page errors, correct title/OG. Script: `scripts/sentry-phase5-responsive.mjs`.
- **Gates**: vitest **370 files / 7,102 passed / 0 failed / 1 skipped** · tsc app+convex 0 · eslint 0 · ui-primitives
  ratchet held 2121/2121 · writer allowlists green · test:agent-system 133/133 · eval:skills 10/10 `tested` ·
  `npm run build` success. Evidence: `docs/audits/2026-12-20-sentry-phase4-5-evidence.md`.
- **Not changed**: Atrium functionality (add-on economics preserved verbatim); no NDPA certification claim; no annual
  price; no new auth/billing stack; no QR pass; offline sync-back still unimplemented and unadvertised.
- **Promoted to production**: commit `ed85e86b` — Convex deploy run 50575000151 **success**, Vercel production deploy run
  50575693711 **success** (pinned full sha; the worklog operator note about short-sha dispatch is confirmed). Live:
  `version.json` sha `ed85e86b` healthy; `/visitormanagement` now serves the Sentry `<title>`/`og:title`; `POST /sentry/sync`
  with a signature but no estate header answers 400 "the global-secret fallback is retired" (the pre-change code answered
  503); `sentryPrivacy:exportSentrySubjectData` is deployed and validating; Playwright responsive acceptance re-run
  **against production** — ALL VIEWPORTS PASS. Rollback path: both deploy workflows accept an older main sha (always a
  known-good ancestor); data changes are additive only.

## 2026-12-20 — Skills Upgrade COMPLETION: §1.3 cap+budget, §1.4 validator, §4.2 catalogue budget restored, §6.7 bindings, §5.3/5.4 cleanup (one continuous execution, owner instruction)

Owner instruction after the Phase 0 verification report: resolve every reported deviation — implement the
activation cap and procedure budget, enforce the §1.4 validator rules, restore the 2,600 catalogue budget,
restore the §6.7 bindings, complete the orphaned-pack cleanup — then test, commit, push, deploy and verify,
without re-opening settled founder decisions.

**§1.3 activation limits (src/agent-system/skillCatalogue.ts)** — `MAX_ACTIVE_SKILLS = 3` and
`SKILL_PROCEDURE_BUDGET_CHARS = 7000` are enforced inside matchSkills: surviving skills are RANKED by distinct
trigger matches (ties by catalogue order; selection independent of object iteration order), the cap rejects the
rest `over_cap`, and the rank-ordered walk keeps a skill only while its rendered section (measured exactly by the
new `skillSectionChars`) fits the remaining budget — non-fitters are rejected whole (`over_budget`, never
truncated mid-step) and the walk CONTINUES so smaller lower-ranked skills still serve. `requires` partners are
resolved order-free (viability fixed point) and re-checked against the final kept set. No catalogue skill
declares requires/conflicts, so every real input converges in one pass; tests exercise the loop synthetically.

**§1.4 validator (validateSkillCatalogue + stemToken)** — new exported `stemToken` (spec's suggested rules,
2 passes) with the pinned stem classes (file/files/filed/filing, verify/verifies/verified/verifying, …;
notice ≠ notion) and `GENERIC_SINGLE_TOKEN_DENYLIST` (compared at stem level). The validator now REJECTS:
denylisted single-token triggers (by stem), triggers containing commas or newlines, limitations containing `|`
or newlines, newlines in single-line fields, and descriptions over 120 chars — and it runs at GATE level
(scripts/agent-system-check.ts now imports and runs it with folderKeys + qualityProfileKeys; regen-skill-md.ts
refuses to regenerate an invalid catalogue). §1.5 trigger edits (validator-driven, fixture-safe — all golden
prompts activate on retained phrases): court_rules_compliance compliance→"compliance check",
deadline→"deadline to file", filing→"filing window"; authority_verification verify→"verify citation" /
"verify the cases" / "cases i cited"; matter_intelligence deadlines→"my deadlines";
motions_and_applications dropped the bare generic tokens motion/application for phrases (notice of motion,
motion paper, draft/file a motion, court application, draft/file an application).

**§4.2 catalogue budget RESTORED to 2600** — `renderSkillCatalogueBlock` now emits identity + purpose only
(`- key (vN): description`; the per-entry trigger list left the block — matching is server-side) and nine
descriptions were tightened to the §1.4 120-char budget (meaning unchanged, listed in the evidence). Actual
rendered sizes: aloa 1,945 chars (12 user-facing skills), aria 848, full-catalogue 1,945+ — all inside 2,600
with NO skill dropped and engineering_intelligence still internal-only (never renders). Version bumps +1 with
changelog lines for every edited skill; all 15 ai/skills/*/SKILL.md regenerated through renderSkillMarkdown
(scripts/regen-skill-md.ts is the new authoring utility; drift pins green).

**§6.7 bindings restored (src/agent-system/registry.ts)** — research += legal_research; aldia +=
contract_review; drafting − contract_review (the §6.7 map is now exact; aloa keeps the documented
engineering_intelligence internal extra; matter_intelligence stays out of ARIA).

**§5.3/5.4 cleanup COMPLETED** — docs/skills-authoring.md created (authoring guide: add-a-skill loop, §4.7
procedure standard, trigger rules, validator rules, budgets, lifecycle, jurisdiction safeguards, placeholder
conventions, §6.7 map) carrying the two facts worth keeping from nigerian-litigation-drafting/README.md (the
litigation document-type list cross-checked against DOCUMENT_TYPE_CATEGORIES — all exist as AST types except
"Notice of Intention to Defend", noted as a gap — and the maximum-context-extraction-before-asking principle);
the pack's {BLUE}/[ORANGE] syntax is explicitly marked non-production. ai/README.md file tree now shows
skills/. The orphaned pack was removed with git rm -r after the D8 grep showed only worklog mentions.

**Preserved founder decisions** (verified untouched): document_qa `tested` (DEF-001), six QC profiles (DEF-002),
ASSISTANT_ENGINE_ACCESS map + ARIA-only tenancy tool (DEF-003), Lagos-only encoded notice engine with honest
not-encoded refusals (DEF-004), AloaChat executor wiring (DEF-005), single [DATE] protocol, live placeholder
pill [n: …], diary semantics, Sentry boundaries, design-token + UI-primitive gates.

**Tests** — tests/agent-system/skillCatalogue.test.ts: 10 new pins (stem classes; zero/one/two/three/four-match
cap; ranking + deterministic ties; over_cap reason; exact-fit budget; combined-overflow drop of the lowest;
high-ranked non-fitter with smaller skills still serving; boundary reasons alongside over_cap; validator
denylist/comma/pipe/newline/120-char cases; denylist stem coverage; §6.7 binding map) + updated pins
(catalogue-block format without triggers; 2600 budget; authority_verification v4). Gates (verbatim):
test:agent-system 153/153 · check:agent-system 76/76 · skill-probe 58/58 (full + --phase 5, exit 0) ·
skillDrivenRound 9/9 · tsc 0 · vitest full + build + lint results below. DEFERRED.md gained a completion
review (no row altered, none reopened).

**Files**: src/agent-system/skillCatalogue.ts, src/agent-system/registry.ts, scripts/agent-system-check.ts,
scripts/regen-skill-md.ts (new), tests/agent-system/skillCatalogue.test.ts, tests/unit/skillDrivenRound.test.ts,
ai/skills/*/SKILL.md (12 regenerated), ai/README.md, docs/skills-authoring.md (new),
docs/skills-upgrade/DEFERRED.md, docs/worklog/worklog-2026-12.md; deleted nigerian-litigation-drafting/.

**Limitation**: none functional. Matching remains exact-phrase by design (the narrower documented Phase 1
approach; stemToken serves the validator, not the matcher). Production skill ROWS pick up the new versions/
triggers on the next founder seed (seedSkillDirectory is idempotent by skillKey).

---

## 2026-12-20 — DraftPro ribbon/workspace compaction pass (owner brief: two-row ribbon, banner removal, page isolation, zoom isolation, compare-pane actionability, Modern-shell confirm fix)

**Scope discipline:** a bounded REFINEMENT over the completed rebuild — no restart of the pagination engine, DOCX
exporter, review model, tab host, launch paths or comparison engine. HEAD at branch-off: `011cc106d38fd02de9f591bdf5d0d83652114a5e`.

### What changed (work items A–H)

- **A. Ribbon — strictly two rows** (`DraftProRibbon.tsx`, `ToolbarPrimitives.tsx`): the tab-content row dropped
  `minHeight: 96 → 61` (40px controls + py-0.5 + 13px caption + pt/pb-0.5). Large buttons 46px → 40px (18px icon,
  10px label kept — nothing microscopic); group paddings tightened (`px-2 pt-1 → px-1.5 pt-0.5`). Every Home group
  converted to ONE horizontal row: Clipboard (Paste + Cut + Copy inline), Font (family + size + B/I/U/S + sub/sup +
  two colour pickers + clear — one line), Paragraph (lists/indent/align + the line-spacing select inline, divider
  between the clusters), Styles (see below), Editing (unchanged). Persona gating, `visibleTabsFor`, grow/no-trailing-
  spacer, legal-block gating all untouched.
- **A/F. Styles primary/overflow split**: the render shows FIVE primary tiles (Normal, Heading 1–4) plus a compact
  `More ▾` control on the ONE Menu primitive holding Heading 5/6 — the model (`ribbonModel.ts`) still owns the full
  7-entry gallery as data; only the render splits `slice(0, 5)` / `slice(5)`. Applying H5 from More exercises the same
  `toggleHeading` schema command.
- **F. Group right-sizing**: duplicate Page Break removed (Layout "Breaks" group deleted — Page Break lives once, in
  Insert → Pages); the Layout "Page Setup" static two-line text group removed (the SAME facts already live as the
  tab-strip caption "A4 · 25mm margins · Times New Roman 12pt").
- **B. Blank-document banner removed** (`DraftProEditor.tsx`): the trivial-prompt hint strip (and its dismissal state)
  deleted; the `promptWasTrivial` prop stays in the host contract (WordProcessor still passes it). The LOAD-BEARING
  upstream suppression guard (`WordProcessor` `shouldSuppress` → `disableAutoDraft`, the 2026-09-23 phantom-document
  fix) is untouched — no banner, no replacement hint strip; a blank open is a normal editor state.
- **C. Action bar**: `h-12 → h-11` so the bar + slimmed ribbon read as one stack; all controls preserved verbatim
  (Back, editable title, Unsaved badge, QAT Undo/Redo, Print/PDF, Save, Save & Close, Close X — all dirty-guarded
  through the one `attemptNavigation` path). One drift fix against the owner acceptance table (row 4: "Print/PDF
  (opens preview drawer)"): the action-bar Print/PDF previously bypassed the drawer and ran the iframe print
  pipeline directly; it now OPENS the preview drawer — the real pipeline stays one click deeper, inside the drawer's
  own Print / PDF button (the File ribbon's direct Print is unchanged).
  through the one `attemptNavigation` path).
- **D. Balanced gutters**: bottom breathing cut from ≈120px to ≈32px (holder `mb-20`→inline `margin: '0 auto 24px'`
  — the inline shorthand was silently overriding the class margin all along — plus `paddingBottom 40*zoom → 8*zoom`);
  top gap made REAL at 24px: the scale wrapper is absolutely positioned at the padding EDGE, so the holder's `pt-6`
  never rendered — the offset now lives on the wrapper (`top: 24`) with `+24` in the reserved `minHeight`. Fit Width
  paths (auto-fit, View tab, footer menu) reserve `−48px` so the sheet keeps ≥24px on each side at fit.
- **E. Zoom isolation**: native `{ passive: false }` wheel listener on `#draftpro-scroll-area` — Ctrl+wheel AND
  trackpad pinch (browsers deliver pinch as ctrl+wheel) `preventDefault()` and step `setZoom` (delta-scaled 2–10%,
  clamped to the existing 0.3–3.0); plain wheel untouched. Root cause of the shell-scaling complaint: no handler
  existed, so Ctrl+wheel fell through to BROWSER page zoom and scaled the entire application shell. Auto-fit refined:
  fit runs once on mount; resize re-fit kept ONLY for width-constrained viewports (`innerWidth < 1024`); every
  explicit user zoom (wheel/pinch/shortcut) sets `userZoomedRef` so a desktop resize never silently resets it.
  Touch pinch, Ctrl+=/−/0, presets, Fit, focus mode and the zoom re-pagination pass unchanged.
- **G. Compare pane — genuinely actionable** (`SplitViewPane.tsx`): real-browser verification found the three pickers
  unreachable whenever they could list something — the pane follows the most recent other RECORD tab, and a document
  record tab renders as full CONTENT (not the summary/empty state that hosts the pickers). Fixed in place, no second
  system: the same picker cluster now also renders under the record summary, and the content footer gains a wired
  `Tabs` control (existing Menu, existing intent) so "Select from Open Tabs" is reachable while a comparison is
  pinned; the footer Replace now carries the browse-menu anchor ref (it previously anchored to an unmounted node).
  Tab-strip DnD payload verified correct (`text/plain` = tab key → `onDropTabKey` resolves the dragged document).
- **H. Modern-shell confirm defect closed** (`ModernWorkspaceShell.tsx`): the shell now destructures AND renders the
  `useConfirm` `ConfirmDialog` node (mirroring App.tsx's `confirmDialogNode`), so `requestCloseConfirmation` resolves
  through THE one dialog. The `test.fixme` in `modern-workspace-draftpro.spec.ts` is a real passing test
  (Keep editing vetoes; Discard changes closes the tab).

### Pin changes (never weakened silently)

`tests/unit/draftpro/ribbonWordModel.test.ts` — updated: `min-w-[46px] → min-w-[40px]` (owner-approved compaction).
Added four describe blocks: two-row compaction (61px floor, NO stacked sub-rows/grids in the Home slice, five primary
tiles + More menu, Page Break once, no Page Setup text group), banner removal + upstream-guard intact, zoom isolation
(passive:false listener, ctrl/meta-only, auto-fit respect + narrow-only resize), balanced gutters (mb-6/pt-6,
8*zoom paddingBottom, −48 fit paths). Suite: 24 → 35 pins.

### Gate results (all green, this round's failures fixed before push)

- `tsc --noEmit` (app) 0 · `tsc -p convex --noEmit` 0 · eslint **0 errors** (warnings: files touched this round lint
  clean; the count drifted 79→80 between the 2026-12-15 handoff and HEAD — not from this round).
- vitest **371 files / 7,159 passed / 1 skipped** (baseline 7,148 + 11 new pins).
- Design-token gate PASS (gray=0, roundedXl/textPx ratchets held) · ui-primitives ratchet **2121/2121 held** ·
  identity audit PASS · writer allowlists green (lint chain) · `npm run build` success.
- Real-browser (Playwright, dev-gated suite against the local Vite dev server, demo bypass): **12/12 passed** —
  launch/upsert no-popup, Escape-closes-pane, dirty-close held, dialog REACHABLE (un-fixme), tab-picker + retention +
  Replace/Clear follow semantics, browse/search renders the selected document, upload PDF (canvas) + DOCX (mammoth)
  with >10 MB / wrong-type inline rejection and the "Temporary file — not saved to the repository" label, drag-a-tab
  resolves the DRAGGED document over a two-tab follow baseline, two-row ribbon on every tab at 1440 (content row
  ≤70px, row fits), 1280/1024/834/390 matrix (height held, scroll absorbs, status bar readable, sheet fits below
  1024 via width-constrained auto-fit), gutters measured (top 24, bottom 24+8, sides ≥24 at 1440), Ctrl+wheel zooms
  the document ONLY (tab bar / ribbon / action bar boxes unchanged, document client width unchanged), footer %
  == rendered scale through wheel + shortcut + preset, plain wheel scrolls without zooming.

### Promote (2026-12-20) — DraftPro compaction round live and verified

- **Promoted commit**: `acdd26a03281af1ee0381c036f5a459f91adc173` (full sha dispatched verbatim to
  `production-deploy.yml`; rebased onto `6b85adb2` before push so the promoted commit is a main ancestor).
- **Promote run**: 50592807669 — **success**. Jobs: quality gate (convex+app tsc, identity audit,
  ui-primitives ratchet, unit suite) ✓; Vercel+Convex deploy & live verification ✓; Cloudflare mirror job ✓ with its
  deploy steps SKIPPED by the workflow's own best-effort gating (see below).
- **Independent production verification (not trusting the deploy step)**:
  - `https://practice-pro-vega.vercel.app/version.json` → sha `acdd26a03281af1ee0381c036f5a459f91adc173`, branch
    main, **status healthy**, builtAt 2026-12-20T06:50:19Z.
  - `POST myFunctions:ping` on the production Convex deployment (gregarious-malamute-537) →
    `{"ok":true,"serverTime":"2026-12-20T06:52:14.309Z"}`.
  - Deployed DraftPro/WordProcessor chunk (`assets/WordProcessor-CHe9-Aw_.js`) carries the round's fingerprints:
    `More styles` control present (×1), banner string "No drafting instruction was provided" ABSENT,
    `minHeight:61` present / `minHeight:96` ABSENT, the passive:false wheel handler present, `slice(0,5)` style
    split present; the shell chunk carries "Discard unsaved changes". The full click-through (DraftPro opens as ONE
    workspace tab, two-row ribbon on every tab at 1440/1280/1024/834/390, gutters measured, Ctrl+wheel isolation,
    footer % sync, compare-pane flows, reachable unsaved-changes dialog) passed **12/12 in the dev-gated Playwright
    suite against the same code** — production's demo-bypass paths do not exist by design, so the browser click-through
    evidence is the dev-server run of the identical promoted tree.
- **Cloudflare mirror (known pre-existing issue, REPORT ONLY)**: the mirror still serves a 2026-09-18 build
  (version.json sha `04d798b36def9e2bb1a0df874d65092b7841dbc3`) and this promote's Cloudflare deploy steps were
  SKIPPED by the workflow's best-effort gating — the stale-asset condition reported across recent promotes persists.
  Not attempted in this round (owner directive: report only).
- **Rollback path**: re-run `production-deploy.yml` with any older main sha (always a known-good ancestor); no data
  migrations in this round (schema untouched).

### Promote #2 (2026-12-20) — final round commit (action-bar Print/PDF drawer fix + e2e action-bar/theme pins)

- **Promoted commit**: `c5b94acbfaf93103ebeef862b01fd2b6cdcd84c6` (full sha dispatched verbatim).
- **Promote run**: 50596323841 — **success**.
- **Independent verification**: `version.json` sha `c5b94acb…` **healthy** (builtAt 2026-12-20T07:29:53Z);
  `myFunctions:ping` → `{"ok":true,"serverTime":"2026-12-20T07:31:26.597Z"}`; deployed chunk
  `assets/WordProcessor-Dxu31FyH.js` carries ALL round fingerprints — `More styles` (×1), banner string ABSENT,
  `minHeight:61` present / `minHeight:96` ABSENT, passive:false wheel handler present, `slice(0,5)` style split
  present, "Print Preview" drawer wired from the action bar. Cloudflare mirror unchanged-stale (report-only, above).

## 2026-12-21 — ALOA Experience Overhaul (Ask · Vox · Court) + Dashboard calendar colour fix

**Owner brief**: "ALOA Experience Overhaul — Ask · Vox · Court Mode — Interface, Intelligence, Workflow
Integration and Production Delivery" (implementation assignment, one continuous pass), plus the separate
report: "You have not brought back the color coding of the events on the calendar… for some reason they are
all grey now" + "when there is more than one event on a particular day… overlapping dots with their
respective representative colors".

### Dashboard calendar — colour coding restored (owner report)

- **Root cause**: the firm's seeded event types store HEX colours
  (`#ef4444/#f59e0b/#3b82f6/#f97316/#10b981` — `convex/myFunctions.ts defaultEventTypes`) while
  `getEventTypeColorClass` recognised only the eight palette NAMES. Every real event fell through to the
  grey `bg-dim-500` default → every dot grey. (The 2026-12-18 fix made dots *visible* for unmatched types —
  but in grey.)
- **Fix**: `colorUtils.normalizeEventColor` (hex/colour-word → palette via nearest-RGB), `resolveEventColor`
  (exact → normalised → fuzzy alias 'Hearing'↔'Court Hearing' → stable FNV-1a palette colour) — an unmatched
  or legacy type NEVER renders grey. `MiniCalendar` shows **one overlapping dot PER EVENT** (up to 4, each
  with its event's own colour) instead of one per distinct colour; day view + full `CalendarView` + Court
  Mode mini-calendar share the resolver.
- **Tests**: `tests/unit/eventColorResolution.test.ts` (seeded hex, aliases, legacy purposes, stability);
  `atriumBriefPartA` pin updated to the new per-event dot contract. Commit `22240701`.

### Ask (AloaChat)

- **Context-aware empty state**: `askSuggestions.ts` builds up to four suggestions from the ACTUAL workspace
  (injected entity → upcoming hearings 14d → open matters → tasks due 7d, drafting always present), with an
  honest loading/empty notice. Static per-product chip grid removed; never fabricated stats.
- **Shared activity status**: `src/assistant/core/activity.ts` (typed `AloaActivity` + label classifier +
  COMPLETE tool map — the 12 legal-engine tools no longer render as raw snake_case). State lives in
  `AloaProvider` (`activity`/`recentActivity`) so closing/reopening the panel mid-generation keeps the
  truthful label instead of a bare cursor. Timer starts at EXECUTION, not send (queue wait shows
  "Waiting for earlier requests…"); the canned 5-second research phrase cycle is deleted; the status bar is
  a polite live region with a small completed-stages trail and reduced-motion-safe dots.
- **Stop ≠ timeout**: `aiRequestQueue.cancelAll()` marks the abort; the queue reports
  "Request cancelled by the user." and the chat settles into an honest "Request Stopped" card instead of the
  false "Request Timed Out" failure.
- **No cross-conversation leak**: tool/progress feedback bubbles now carry `__convId` (the merge previously
  showed them under every conversation until reload).
- Tests: `aloaActivityStatus.test.ts`, `aloaHandoffAndSuggestions.test.ts`; all existing ALOA suites
  (top-row standard, FAB frame, send integrity, Phase R, Atrium isolation, single surface, court entry)
  pass unchanged.

### Vox (Quick Capture)

- **Honest states**: new `requesting` phase (mic permission), `queuedReason` ("offline" vs "pending" —
  reopening an online still-transcribing capture no longer claims "You're offline"), server-side `failed`
  captures surface as errors instead of forever-processing, the ready-poll caps its misses, always clears on
  finalize-error (interval leak fixed; the error copy actually renders now), and unmounting mid-take
  stops+flushes+CLOSes the capture so a live recording is never silently discarded by a mode switch.
- **Confirm destructive actions**: discarding a live take asks for confirmation (was a one-tap purge next to
  Stop); busy flag includes `requesting`.
- Court dictation rides the same hook — `DictationBar` gained the requesting state; saving a sitting resets
  dictation so the composer never reopens with a stale "Transcript ready to review" banner
  (`useCourtDictation` line-cap raised to 270, documented in the ratchet test).

### Court Mode

- **Backdated sittings recorded AS that date**: `useOutcomeSave` now passes `sittingDate` to
  `recordProceeding`; the sitting's order `madeOn` / application `filedOn` use the sitting date too.
- **No duplicate sitting after a partial failure**: when the linked order/application record fails, the
  sitting STILL clears text/next-date and fires `onSaved` (the failed capture stays for a card retry). The
  old early `return` kept the whole draft, so a second Save duplicated the note/proceeding.

### Cross-mode (the one typed contract)

- `src/components/aloa/handoff.ts` — `AloaHandoff` (source/destination modes, matter/document/capture/session
  ids, bounded text ≤2000 chars, `requiresConfirmation`, `returnTo`). Only validated identifiers travel;
  firm access stays server-side; no source record is duplicated.
- Court → Vox: "Open in Vox with Context" builds the typed handoff bound to the matter ACTUALLY open in the
  composer (was the stale `panelInitialMatterId`) — the redundant double `setCourtHandoff` is gone.
- Court → Ask (new): "Ask ALOA →" in the composer; Ask pre-fills the composer and injects the matter entity.
- Vox → Ask (new): TriageCard "Ask ALOA" hands recording text + captureId to Ask (no transcript copy-paste).
- `courtModeIntent` pins updated to the typed contract (same coverage, stricter assertions).

### Verification

- Local gates at commit time: `tsc --noEmit` clean; vitest suites touched by this round all green
  (calendar 47, ALOA core 122, Vox/Court 149→148+1 fixed, activity/handoff 17, court-intent 84).
- Full gate run + production promote: recorded in the promote entry below (appended after deploy).

## 2026-12-21 — DraftPro document-processor upgrade, round 1

- **Pagination (the owner's screenshot)**: root cause traced — a continuous ProseMirror document
  with margin-top jumps could only move WHOLE blocks, so a paragraph taller than the space left on its
  page overflowed into the inter-page gutter and was cut; the page-number stamp (opaque white, z-30,
  above the editor's z-20) painted over it. Fixed with a **line-level continuation** layer:
  `pagination/continuation.ts` (pure) + spacer-widget decorations in `AutoPagination` — a block-level
  inert spacer at the start of the first line that no longer fits, so the line continues at the next
  page's content top. One document, one editor, no text node split, no page-break node inserted,
  undo/copy-paste untouched. Measured per rendered line box, zoom derived from the box; iterative but
  bounded (3 rounds); tables/images are never split.
- **Page numbers are opt-in now** (`enabled: false`); the stamp lost its opaque background and moved to
  a new named tier `Z_CLASS.pageStamp` (`z-15`, below the body) so it can never slice text.
- **Ribbon**: the line-spacing buttons called `selectAll()` (reformatted the whole document) — replaced
  with a selection-aware control showing the live value; **paragraph space before/after** added as real
  document attributes (`extensions/ParagraphSpacing.ts`) with a reset; styles dropdown widened.
- **Legal typography**: superscript/subscript were already real marks — added Word-convention shortcuts
  (Ctrl/Cmd+Shift+= / Ctrl/Cmd+=) and fixed DOCX export to emit `<w:strike/>` (strikethrough was silently
  dropped).
- **Verification**: real `.docx` archives are now built, unzipped and asserted (`docxArtifact.test.ts`);
  new `paginationContinuation` (6) + `paginationWiring` (6) + `legalTypography` (9).
- **Also fixed**: `utils/attentionCentre.ts` was mentioning `nextAdjournedDate` without a register entry
  — registered as a read; the sole-writer guard is green again.
- **Gates**: tsc app+convex 0 · eslint 0 · ui-primitives ratchet held 2121/2121 · design tokens green ·
  vitest **378 files / 7,225 passed** · build success.
- **Deployed**: commit `aec7630`, production deploy pinned to `2b6941a`; live `version.json` sha
  `2b6941a8` healthy; the deployed `WordProcessor-*.js` chunk verified to contain the new pagination +
  spacing code. **Not** verified visually in the auth-gated editor — deferred with a plan.
- **Deferred (documented)**: ruler, image NodeView (handles/rotation/containment), visual print/PDF
  re-verification, table/numbering end-to-end re-verification.
  Report: `docs/audits/2026-12-21-draftpro-upgrade-report.md`.

## 2026-12-21 — Procedural party engine + caption composer (DraftPro + VEGA foundation)

- **legal/procedural/parties.ts** — structured party model (identity · capacity ·
  role · status · presentation) + the event/transition engine with the legal rules
  enforced in code and pinned by tests: filing ≠ granted; grant-with-modifications
  applies the ORDERED role; refused leaves the structure untouched; substitution
  REPLACES; third-party keeps its own identity; a death invents NO representative
  (flagged); a correction never changes identity; history is append-only.
- **legal/procedural/caption.ts** — cause-title / motion-caption composer:
  substantive titles, joinder motion captions (existing parties in position + the
  proposed party under its own heading — never dropped into BETWEEN), third-party
  notices, substitution applications, estate captions. Emits REAL DraftPro nodes
  (partyRow dotted-leader rows, party groups, genuine sup/sub marks — never
  Unicode lookalikes), no typed dot strings, no hardcoded party counts.
- **legal/procedural/jurisdiction.ts** — court profiles with an honest verification
  discipline: logic is universal; citations are per-court and `unverified` unless
  quoted verbatim in the repo (SC Order 4 Rule 15). Lagos rules never applied to
  the FHC; unknown courts are refused, not guessed.
- **DraftPro**: new `PartyCaptionPanel` (build parties · record events · review the
  consequential-actions checklist · preview and insert the caption at cursor as
  real nodes; a proposed amended title is inserted "FOR COUNSEL'S REVIEW — NOT
  FILED"); ribbon button "Caption & Parties".
- **Tests**: proceduralEngine.test.ts (30) covering the brief's fixtures —
  representative, estate, pending/granted/refused/modified joinder, third-party,
  substitution after death, continuation, correction, disability capacities, long
  multiline descriptions, mixed sup/sub, jurisdictional separation.
- **Gates**: tsc 0 · eslint 0 · ratchets held 2121/2121 · tokens green ·
  vitest 383 files / 7,289 pass · build success. Deployed (Vercel, pinned sha).
- Report: `docs/audits/2026-12-21-civil-procedure-foundation.md` (audit inventory,
  knowledge architecture, coverage matrix, roadmap, limitations — the VEGA brief's
  phase-0/1 deliverables; the wider lifecycle engine is roadmap, not claimed).

---

## Task 2026-12-21 — "Offline-First Transformation — durable foundation + PWA offline shell (owner brief Parts A–H, phases 0–2)"

**Owner direction (shape):** "We are not starting from zero. We are upgrading
an existing offline-capable application into a properly designed
offline-first application." Build on `offlineBoot.ts`, `useOfflineQueue.ts`,
`DataProvider.tsx`, `audioQueue.ts`, `CommandPalette.tsx`,
`documentVersions.ts`, Capacitor — never rebuild what exists. Do not
mistake cached data for offline functionality; do not compromise
confidential records; deliver working improvements, not an audit.

### PART 0 — verified baseline (what actually existed)

- `offlineBoot.ts`: boot-grace (8s native / 14s web), cached-user record
  (Admin/Founder demoted, `isOfflineCache` flag), appState snapshot in
  **localStorage** — silent `QuotaExceededError` swallowed writes.
- `useOfflineQueue.ts`: 13 registered mutations, single-flight replay lock,
  merge-back, R16 fresh-bearer injection, trust idempotency keys — but
  localStorage-only, two outcomes (replayed or silent), validation failures
  DROPPED with a toast (the user's change ceased to exist).
- `audioQueue.ts`: real IndexedDB (`practicepro_voice`) with backoff,
  dead-letter per segment — the durability pattern to generalize.
- CommandPalette: server search (`api.search.searchAll`) + local Fuse
  fallback — the fallback IS the offline search path; nothing rebuilt.
- `documentVersions.ts`: pure version-snapshot engine riding updateItem.
- PWA: manifests + install prompt existed; **no service worker anywhere**
  (the install copy even said "there is no service worker").
- `scripts/offline_audit.py`: mutation coverage audit (kept authoritative).

### PART 1 — durable local persistence (B2)

New `src/services/offline/localDatabase.ts` — ONE database
(`practicepro_local`, versioned via upgrade blocks, never recreate):
`snapshots` / `queue` / `conflicts` / `documents` / `meta`, firm-scoped
keys, transactional single-record writes (an interrupted write leaves the
prior record intact), quota estimation, sign-out purge. Voice keeps its own
specialized DB by documented decision (no competing general store).
`offlineBoot.ts` gains `writeAppStateCacheDurable` /
`readCachedAppStateDurable` (IDB authoritative, localStorage legacy mirror,
**fresher-wins** at hydration); DataProvider now writes the durable snapshot
**online too** — the first-ever offline experience works without a prior
offline period.

### PART 2 — the durable mutation queue (B4/B5)

`useOfflineQueue.ts` upgraded, not replaced (registry, single-flight lock,
merge-back, R16 bearer injection all preserved):

- **Op states** (syncPolicy `QueueStatus`): pending → syncing → done, or
  failed (backoff 30s→10m), failed+requiresAuth (expired session — parked,
  resumed at next sign-in, never dead-lettered), dead (permanent rejection
  OR 8 exhausted retries — parked for review, NEVER silently dropped), and
  `done` purge hygiene. Legacy localStorage items are ADOPTED at hydrate.
- **Backoff + cross-tab**: exponential schedule with a ceiling; Web Locks
  cross-tab replay lock where available (the per-tab lock stays).
- **Conflicts**: a queued `updateItem` replays only if the server row has
  not been written since the edit (`isConcurrentServerWrite`; server
  `updatedAt` is an ISO string — normalized; our own replays are recognized
  via `ownReplayWindows` so editing one row twice offline never
  self-conflicts). Conflict records preserve localBefore + localEdit +
  serverAfter; the status popover offers Apply mine / Keep theirs. Known
  limit documented: detection is client-side at replay time; server-side
  conditional writes are out of scope (no DB architecture changes).
- **Credential hygiene**: `sanitizeQueueArgs` at queue time strips
  credential-shaped keys recursively; the legacy shape's sessionToken is
  dropped on the floor. Replay injects the current bearer only.
- **Status pill**: dead/conflict/requiresAuth now surface BEFORE
  reconnecting ("Offline · 3 queued · 1 need attention") with the compact
  review actions (ui/ primitives — ratchet held at 2121).

### PART 3 — PWA offline application shell (B1)

`public/sw.js` (hand-written, no new runtime deps): precaches the shell,
parses index.html to precache the hashed bundles (first-load-gap fix —
assets fetched before the worker activates are re-cached at install),
cache-first for `/assets|icons|brand|fonts|vendor/`, network-first
navigations with cached-shell fallback (4s race), `version.json`
network-first. **Never intercepts cross-origin traffic** — Convex, payments
and AI endpoints are never cached; verified: zero cross-origin entries.
Updates wait (no skipWaiting, no forced reload) — pending work lives in
IndexedDB and survives every cache change. Registration: prod/staging web
only, skipped on native (the APK ships its shell), fire-and-forget.
Android boot remote-deps audit: fonts self-hosted (@fontsource, pinned by
existing tests), no boot-time CDN fetches.

### PART 4 — security (B3)

Sign-out now calls `purgeAllLocalData()` (all durable stores + legacy
localStorage mirrors) — device handover never leaks a firm's records, queue
or drafts. Voice pending recordings deliberately kept (never-lose
guarantee, no firm records, upload-only under a valid session). Offline
access staleness policy: snapshots older than 14 days are flagged
(`isOfflineSnapshotStale`) — a notice, not a lockout. Cached-role demotion
and bearer-free queue args documented in `docs/offline-architecture.md`.

### PART 5 — tests + evidence (I)

- New suites (105 tests): `offlineSyncPolicy` (decisions),
  `localDatabase` (fake-indexeddb: isolation, purge, documents, conflicts),
  `offlineQueueDurability` (never-silently-drop, requiresAuth parking,
  conflict preservation, credential hygiene, purge wiring),
  `offlineBootDurable` (durable snapshot, fresher-wins, staleness).
- `scripts/offline_shell_probe.mjs` — REAL network-disconnection browser
  test against the production build (Playwright): SW registers + activates,
  shell caches (11 entries incl. hashed bundles), **cold offline reload
  boots the app shell**, version.json survives offline, zero cross-origin
  cache entries, stable across repeated offline reloads — 8/8 checks pass.
- Two source pins updated to the new durable mechanisms with the SAME
  invariants (merge-back mirror capture; last-synced stamp semantics) — no
  assertion weakened.
- Full gates: vitest 7,398 pass / 1 pre-existing skip · tsc 0 ·
  agent-system check 76/76 · design-token gate green · ui-primitives
  ratchet 2121 held · writer guards green · production build success.

### PART 6 — what still requires connectivity (honest)

Records never fetched before; all non-queued mutations (uploads, real-time
messaging, portal replies); conflict/dead-letter/auth-blocked resolution;
voice transcription. Authenticated end-to-end offline editing against a
staging deployment (device-grade) remains unverified — unit + browser-shell
evidence above; listed as the next round's first task.

Docs: `docs/offline-architecture.md` (developer-facing, the boundaries and
the security model). No new settings section; the user-facing surface is
the existing status pill.

## 2026-12-22 — Product-Scoped PWA Architecture (installation identity, auth isolation, entitlement enforcement)

Owner brief: four installable products (Vega / Atrium / Komplete / Sentry)
from one codebase — each with its own installation identity, its own
product-specific auth landing, hard server-side product/entitlement gates,
and per-product storage isolation. Architectural correction + completion,
not a rewrite; no new auth system, database, domain or deployment.

### Phase 0 discovery (verified against source, not docs)

- `resolvePwaSurface` (?shell= marker → route → cached product → neutral)
  existed with NO persistence — Komplete's `/?shell=komplete` lost its
  marker on first navigation, and after logout the neutral brand showed.
- `authStorage.ts` scoped by display mode only (`:pwa`/`:web`) — two
  installed products shared one session namespace.
- `PwaAuthLanding` rendered the full portal strip (Residents' + Clients' +
  Gatehouse) on EVERY surface.
- No Sentry manifest, no Sentry install variant, no server-side
  product-access resolver; `/sentry/admin` rendered for ANY signed-in user.

### Implemented

- **Phase 1** `src/config/productSurfaces.ts` — the canonical typed
  registry (ids, manifests, start URLs, markers, theme colours, landing
  copy, per-surface auth entries, admission matrix, route classifier).
  Legacy aliases (`legal`/`property`/`unified`/`komplete`/`sentry`) keep
  resolving; product identity ≠ plan ≠ entitlement ≠ role ≠ portal identity
  — explicitly separate vocabularies.
- **Phase 2** Sentry manifest (`/sentry-app`, start `/sentry?app=sentry`) +
  192/512/maskable icons generated from the Gatehouse construction
  (`scripts/generate-sentry-brand-assets.py` extended); Sentry install
  variant in the ONE prompt machinery; workspace scopes stay `/` (root-level
  routes); portal manifests untouched.
- **Phase 3** `authStorage.ts` surface-scoped namespaces
  (`:pwa:vega|atrium|komplete|sentry`; web shared; portal PWAs stay
  surfaceless). Surface resolved at module load BEFORE auth restore.
  Migration: legacy `:pwa` keys adopted ONLY when the payload's product is
  consistent with the surface; adoption MOVES (no token duplication);
  ambiguous sessions go through server validation. Logout clears only the
  active namespace.
- **Phase 4** `PwaAuthLanding` renders from the registry: Vega = login/
  signup only; Atrium adds the Residents' Portal; Komplete = login/signup
  only; Sentry fallback = its two doors; no Clients'/Gatehouse buttons on
  workspace launchers; per-surface browser titles (Phase 8).
- **Phase 5** THE SERVER RESOLVER `convex/sessions.ts →
  resolveProductSurfaceAccess` (bearer-only args; session → user → firm →
  canonical product via `normalizeServerProduct` in tierLimits →
  trial-aware plan → `vmsEntitlementSnapshotOf` read-only Sentry snapshot
  in visitorManagement). Client: `useProductSurfaceAccess` (reactive — firm
  switches revalidate; offline continuity cache bound to bearer+surface,
  ignored online) + `ProductSurfaceGate` wrapping the workspace shell +
  `SentryAdminGate` on `/sentry/admin` + mismatch screen (never mounts the
  workspace; Open correct workspace / Sign out; honest upgrade link) +
  `PWA_*` error-code registry (docs/ERROR_CODES.md). A Komplete SUBSCRIPTION
  is never proof of Sentry.
- **Phase 6** `classifyRoute`/`routeClassBehindWorkspaceGate` — portal
  logins, `/sentry`, `/gatehouse`, `/reset-password`, `/setup-password`,
  `/apply/*`, marketing and legal docs EXEMPT; only workspace-class staff
  paths gated. Deep links/recovery flows untouched.
- **Phase 7** `public/sw.js` verified (static shell only, network-first
  navigations, no authenticated caching, no skipWaiting) + hardened:
  activate now deletes only obsolete `practicepro-*` caches (it previously
  deleted ANY unrecognised same-origin cache). Per-product worker scopes
  documented as not achievable without a domain change — manifest identity +
  storage isolation are the enforcement layers.
- **Phase 8** title/manifest/name consistency (landing + Sentry portal PWA
  context brand swap, data-driven from the registry).
- **Phase 9** client-portal embedding boundary recorded as a design note
  (docs/pwa/product-surface-architecture.md §9) — no embed framework built.
- **Phase 10** new suites: `productSurfaces.test.ts` (87) +
  `authStorageSurface.test.ts` (19) — manifest identities on disk, launcher
  matrices, the full Phase-10 admission matrix, route exemptions, alias
  parity across the three vocabularies, migration consistency decisions,
  resolver/gate source pins, error-code hygiene. NO existing test weakened.

### Gates (actual results)

- vitest: 7,560 pass (7,454 prior + 106 new) / 1 pre-existing skip.
- `npx tsc --noEmit`: 0 errors (the resolver's handler return is explicitly
  annotated to break the api typeof cycle).
- lint + all writer guards green; ui-primitives ratchet IMPROVED
  2121 → 2118 (baseline tightened and committed).
- Production build: success (dist healthy, sha-stamped version.json).

### Honest limitations

- One service worker per origin — per-product offline shell isolation needs
  a domain change (documented, deferred per the round's own scope rule).
- Gatehouse/CSO station sessions re-auth once after this deploy (their key
  is deliberately NOT in the migration list — adopting a product-less
  payload into whichever shell opens first would leak it across surfaces).
- Offline surface admission rides the LAST server verdict (bound to the
  bearer+surface) or, for legacy sessions with no verdict, the offline
  cached user's product — degraded-mode semantics re-asserted on reconnect.
- Device-grade validation of the mismatch screens on real installed PWAs
  (Vega + Atrium + Sentry side by side) remains a manual checklist.

## Task 2026-12-22 — "COMPLETE THE LEGACY CONVEX MIGRATION ENGINE" (implementation, §29 boundary absolute)

Owner brief: complete the missing engineering capability — the import executor
in `scripts/migrate-legacy-convex.ts` (previously exit 3 / unimplemented) —
without bypassing the original approval protocol. "Building the executor does
NOT authorise executing it."

### Implemented (one framework — the existing tool extended, never a second one)

- **Gate battery (`verifyApprovalGates`)** — 11 fail-closed checks: manifest
  version, owner-approval block, cohort definition, source deployment identity
  (pinned `gregarious-malamute-537`), EXACT source checksum (computed vs
  manifest, byte-exact), target deployment, fresh dry-run reference (7-day
  freshness), per-table approvals with decision refs (unlisted tables default
  EXCLUDED — no name-based auto-approval anywhere), auth-sensitive tables
  (`sessions`/tokens/password-bearing) NEVER approvable as safe/transform,
  target/match-key validity, explicit storage policy.
- **Approved import executor (`executeApprovedImport`)** — TWO-PASS: pass 1
  inserts in dependency order with per-record transforms (renames, dropFields,
  unknown-field strip, `_id`/`_creationTime` → ledger provenance); pass 2
  remaps EVERY reference through the explicit legacy→target ID map, validates
  (dangling required → reject + compensate; dangling optional → null +
  report; cross-tenant → reject + compensate, firms never merged). Planning
  (`planApprovedImport`) is pure: cohort scoping, structural validation at
  plan, duplicate detection (first wins), dependency tiers with cycle
  collapse.
- **`legacy_migration_refs` ledger** — schema table + internal functions
  (`convex/migrations.ts`: legacyImportProbe/legacyTableCount/
  legacyLedgerLookup/legacyLedgerByMigration/legacyInsertRecord/
  legacyResolveRefs/legacyReject/legacyRollbackEntry/legacyFindByMatchKey).
  Record + ledger row written in ONE transaction; idempotency by ledger
  lookup + an in-transaction backstop; statuses imported/refs_resolved/
  rejected/rolled_back; all internal (deploy-key CLI + dashboard only — the
  repo's established SEC-13 ops contract).
- **Adapters** — `InMemoryTargetAdapter` (deterministic, recovery constructor)
  and `ConvexCliAdapter` (`npx convex run migrations:*` + CONVEX_MIGRATION_
  DEPLOY_KEY env, never logged; pre-flight probe fail-closed if the module is
  not deployed to the target yet). Default adapter is memory: no deployment is
  contacted without the explicit `--target-adapter convex`.
- **Storage reconciliation** — metadata ↔ blob verdicts per object
  (metadata+file / metadata-only FILE MISSING / file-only) from the export's
  `_storage/`; missing-blob records are rejected, never silently imported.
- **14-section readiness report** (`--report-mode readiness`) — CONFIRMED /
  PROPOSED / UNRESOLVED separation; generated against the REAL recovered
  export: 191 tables / 17,052 records, checksum
  `4662bfd7…` (dir) + pinned zip `f726d56d…` (both on record), storage 31/31
  metadata+file, 7 unmapped users, cohort volume 3,284 in / 1,241 out /
  943 orphan → `docs/audits/2026-12-22-legacy-migration-readiness-report.md`.
- **CLI** — `--approval-manifest`, `--target-adapter memory|convex`,
  `--deployment`, `--journal`, `--rollback`, `--verify-checksum`,
  `--report-mode readiness`, `--quiet`; exit codes 0/2/3/5 documented.
  `--import`/`--approve-table` WITHOUT a manifest still exit 3 STOP (the
  original tests hold unchanged).

### Tests (+36 — nothing removed, nothing weakened)

`tests/unit/migrateLegacyConvexImport.test.ts`: the gate battery (wrong
deployment/checksum, missing approval, stale dry-run, auth-sensitive sneak
attempt, unapproved-table exclusion, bad match key, CLI STOP preservation)
+ the owner's 15 scenarios: empty target, partially populated target +
existing-target collision (skip, never merge), duplicate source records,
missing references, circular references (cycle resolved in pass 2), cross-firm
references (rejected + compensated), invalid field types, missing required
fields, interrupted import (accounted state), retried import + idempotent
reruns (zero duplicates), partial batch failure, rollback to baseline, storage
references, journal completeness, ledger-shape contract. Real-repo-schema
read-only pins included.

### Gates (actual results)

- Convex tsc 0 · root tsc 0 · eslint on all touched files clean.
- Full lint battery green (ui-primitives ratchet 2118 held; all writer guards
  green; checkConvexFallbacks green).
- vitest: 7,625 pass / 1 pre-existing skip (399 files) — includes the 23
  unchanged legacy migration tests and the 36 new ones.
- Real-export demonstrations (read-only): pinned-zip checksum MATCH;
  unapproved manifest → `manifest INVALID → STOP exit 3, nothing written`;
  wrong-checksum manifest → `FAIL source-checksum → GATE FAILURE, exit 3,
  nothing written`.

### Separate defect — tests/e2e/staging-auth.spec.ts:77 (root-caused + fixed)

The staging surface serves a bundle wired to `shiny-echidna-432`, whose
backend answers the public `myFunctions:ping` with the free-plan disablement
error (live probe; production's `grand-starfish-982` answers `{"ok":true}`).
The signup smoke's `startSignup` round-trip therefore never reached the
verification screen — a CONFIG failure, not a test-assumption drift (the
`6-digit code` copy matches Signup.tsx verbatim). Fix: pre-flight backend
diagnostic in the signup test (read the bundle's own version.json backend
marker → probe myFunctions:ping → skip with the precise reason + owner fix
when not serving). When the backend serves, every assertion runs unchanged —
nothing weakened, authentication not bypassed. Owner action (staging
CONVEX_STAGING_* secrets) documented in CONVEX_TEMPORARY_SWITCH.md §6.

### Carried forward as explicit owner decisions (never invented)

13 Rule-B empty test firms (Batch 3 in/out — zero core records, 1–21 ALOA
conversations each, 3 with a mapped user); 7 unmapped users (1 firm-less
Founder + 6 test/probe Admins); the approved-source-checksum requirement; the
verbatim cohort-rule text (not on disk — must be re-confirmed by the owner);
auth-sensitive table treatment; per-table manifest approvals. All recorded
with evidence in the readiness report §14.

### NOT done (by design)

No production import, no `--apply`-equivalent, no deployment of the new
migrations module, no production record touched, no legacy source record
altered, no pinned baseline changed. The schema addition + migrations module
ship with the next approved deploy; until then `--target-adapter convex`
fails closed at the probe. Committed on
`feat/legacy-migration-import-executor` (not merged to main — merge is the
owner's call).

---

## Task 2026-12-22 — "Master Outstanding Work Recovery, Verification & Delivery Register"

Executed the full repository and GitHub state audit against `origin/main`
(`08ed027` / `9bbea36`):
1. **Verified already-completed workstreams (no duplicate rebuild):**
   - Skills Phase 4 (6 skills) & Phase 5 (`get_tenancy_notice_period`, ARIA-only),
     `DEF-001..005`: `agent-system-check` 76/76, `agent-system-eval` 6/6 profiles,
     `skill-eval` 15/15 `tested` (`coverage=covered`).
   - Sentry Phase 0–5: 17/18 suites (285/286 local, green on Linux CI `#918`),
     `SentryLanding.tsx` QR claim removed, global webhook fallback retired.
   - DraftPro Word ribbon & continuation pagination: core pure suites green.
   - Shortlet (`feature/atrium-shortlet-stage1`): 100% contained in `main` (0
     unmerged commits, 0 conflicts), 62/62 Shortlet tests pass, `G1/G2/G3/G5/G6`
     gates preserved OFF.
   - Atrium Rent & Receipt Integrity: 83/83 tests pass (`rentManagementScope`,
     `rentWestsydeVerification`, `receiptDelivery`, `residentAttention`,
     `roundEBackfill`). Historical financial records left untouched.
   - Dependencies & PRs: 0 open PRs, 0 open Dependabot alerts.
2. **Infrastructure & Workflow Fixes:**
   - Updated `.github/workflows/convex-receipt-audit.yml` and
     `.github/workflows/convex-tenancy-reconcile.yml` to target
     `CONVEX_CONTINUATION_DEPLOY_KEY` (`grand-starfish-982`) with a fail-closed
     guard instead of retired `CONVEX_DEPLOY_KEY` (`gregarious-malamute-537`).
3. **Delivery Register:**
   - Recorded consolidated status across all 8 workstreams in
     `docs/audits/2026-12-22-master-delivery-register.md`, isolating the
     remaining owner actions (`CONVEX_CONTINUATION_DEPLOY_KEY` secret, Vercel
     Git disconnect + `VITE_CONVEX_URL` env update, `CLOUDFLARE_API_TOKEN`
     rotation, and authorised dry-run/remediation sign-offs).

## 2026-12-23 — Onboarding, Nigerian location directory, contacts & Founder review rebuild

- **Round:** rebuild of the 2026-12-23 owner-brief implementation (Atrium
  onboarding, governed Nigerian location directory, contacts toolkit,
  Founder Location Intelligence & Directory Review) after the sandbox
  recycle lost the uncommitted working tree. Re-implemented from the owner
  brief + prior delivery report; generator `scripts/gen_nigeria_locations.py`
  survived and re-produced `src/data/nigeriaLocations.ts` from a fresh
  OCHA/HDX COD-AB download (37 admin1 / 774 admin2 units).
- **Commit:** `cc8c5da` on `main` (on top of unpushed `b885ff2`; origin/main
  at `47cbe3b`).
- **Gates:** convex+root tsc 0 errors; eslint 0 errors (81 pre-existing
  warnings); UI-primitives ratchet tightened 2118 → 2112 (baseline
  committed); vitest 8009 passed / 1 skipped (new suites: nigeriaLocations
  28, contactsImport 34, atriumOnboardingProfile, locationDirectoryGovernance
  27 source-level security tests; foreground-overrides gained the
  `file:text-white` shape + test-set entry); consumer PWA build green;
  Founder admin build green.
- **Delivery state:** `committed` — NOT pushed. Both the GitHub push
  (no PAT in this environment; the custody-store copy was lost with the
  recycled sandbox) and the Convex production deploy (no deploy key
  configured here) are `blocked-by-owner-decision:credentials`. Per the
  production-first policy, pushing `main` triggers the authoritative
  pipeline (quality gate → Convex `grand-starfish-982` code deploy → Vercel
  production frontend → live verification). A `git bundle` of the unpushed
  range is archived outside the repo as a durability copy.

## 2026-12-23 — Rebuild round deployed to production (restore → rebase → push → CI deploy → live verification)

- **Round:** the 2026-12-23 rebuild (previous entry, state
  `committed — NOT pushed`) was restored from the durability bundle after a
  second sandbox recycle wiped the local checkout (bundle
  `practicepro-main-unpushed.bundle` + three patches survived in the custody
  store; `git bundle verify` clean against the prerequisite base). The owner
  supplied a GitHub PAT in-chat — Option A of the delivery handoff.
- **Integration:** `origin/main` had advanced twice during the cycle
  (`47cbe3b` → `4654a716` portability/email/telemetry rounds, → `ac04d878`
  design-token + APK-bump rounds). The three rebuild commits were rebased
  onto the moving tip (twice, as automated bump commits kept landing).
  One real conflict: `updateItem` args — origin added `expectedUpdatedAt`
  (optimistic concurrency) while the rebuild added the optional `location`
  arg; resolved as a UNION (both kept), with the handler verified to carry
  both paths (location whitelist normalization on createItem/updateItem AND
  the expected-revision conflict check).
- **Gates (local, on the rebased tree):** root `tsc --noEmit` 0 errors;
  eslint 0 errors (85 warnings); UI-primitives ratchet + all 7 sole-writer
  guards green; design-token gate `rounded-xl 74/74`; vitest **8176 passed /
  1 skipped** across 432 files (up from 8009 — origin's new suites included);
  consumer PWA build green; Founder admin build green.
- **Push:** `ac04d878..e2c45af4` fast-forward to `main` (rebased commits
  `33ac212e` security, `664c420c` rebuild, `e2c45af4` worklog).
- **CI (run 51247366476 "Deploy to Production", sha `e2c45af4`):** quality
  gate SUCCESS; **Convex production backend `grand-starfish-982` deploy
  SUCCESS** — the `CONVEX_CONTINUATION_DEPLOY_KEY` secret was minted by the
  owner between rounds and the backend step is no longer skipped; Vercel
  production frontend deploy + "healthy and serves the deployed commit"
  verification SUCCESS; Cloudflare mirror SUCCESS. Same sha: staging deploy,
  E2E smoke, Admin APK build, CodeQL all green.
- **Live probe:** `version.json` → sha `e2c45af4…`, branch `main`,
  `backend: grand-starfish-982`, `status: healthy`,
  `markedHealthyAt 2026-12-23T04:37:52Z`.
- **Follow-up fix (this commit):** the standalone Tests workflow's
  design-token gate flagged the new Atrium relationship option card for the
  deprecated `rounded-xl` (repo-wide 74 → 75). Converted to `rounded-2xl`
  to match the sibling jurisdiction card; ratchet restored 74/74. The
  remaining neutral-scale warning (`TasksWidget.tsx` 28 → 34) predates this
  round — that file is untouched by it.
- **Second follow-up fix (next commit):** origin's `efccb38c`
  (set_woosh_mail_env mode) tripped the `emailOps` drift pin — its new
  comment contained the literal `env list` substring that the pin forbids
  ANYWHERE in the workflow file; Tests, Build APK and Deploy-to-Staging all
  went red on `efccb38c` BEFORE this round. The comment was reworded
  (intent preserved — no command in the workflow prints secret values or
  environment variables); the pin passes 15/15 again.
- **Delivery state:** `production-verified` — frontend AND backend live from
  the rebuild. Outstanding: typed-hardening follow-up for the deliberate
  `(api as any).locations` references (one `npx convex codegen` against the
  deployed backend, then tighten); `TasksWidget` semantic-token drift
  (pre-existing, owner round); Thread A legacy-data import
  (`gregarious-malamute-537` → `grand-starfish-982`) still
  `blocked-by-owner-decision:credentials` and unrelated to this round.

## 2026-12-24 — Atrium E2E programme: staging execution (r4→r7), defect fixes, production backend deploy

- Continued the programme from the prior session's local fixes (commit `e887db77`): merged origin/main (15 commits incl. notification counters + Sentry standalone), convex tsc 0 / root tsc 0 / lint clean, deployed to `dev:sincere-avocet-927`.
- Four REAL staging rounds: r4 62/6/7 (10 failure artefacts triaged: 2 product + 4 test-assumption classes), r5 aborted mid-run (fixes landed under it), r6 68/0/7 first all-green, r7 definitive 70/75 executed green (B3b staff-join chain + I12 lockout burn converted from gated to EXECUTED).
- Product fixes: C11 fail-closed Pay-Rent hydration gate (DashboardTab/PaymentsTab) — backend was already correct (probe-verified); test-layer fixes only where the documented contract said so (path routes, R13 revocation contract, browser-side predicates, identity-verified portal login, fail-loud logout, finalize fixme counting, runner reporter override).
- QA harness: new key-gated `/qa/signup-code` (QA-domain scoped, read-only) + reseed clears lockout state.
- Production: backend deployed to `grand-starfish-982` (continuity path; ping ok; `/qa/*` refuse — no QA key on prod; drifted empty `procedural_bundles`/`procedural_bundle_documents` tables recorded, no data loss). Push to main BLOCKED — `GITHUB_PAT` empty in the custody store (owner action).
- Deliverables: `docs/audits/2026-12-24-atrium-e2e-execution-report.md`, `-defect-register.md`, `-staging-readiness.md`, programme doc updated, delivery register row appended.
- Vega: untouched, never executed (draft files 0 diffs; npm script refuses by design).

## 2026-12-24 — Atrium E2E programme COMPLETION: push cleared, production pipeline deploy, first CI dispatch, D10

- Owner supplied a GitHub PAT (chat-transmitted — rotation flagged as MORE urgent, provisioned into the off-repo custody store). The documented merge-then-push sequence ran exactly as the readiness record prescribed.
- Merged origin/main (10 commits: vega bundle persistence backend `f2df0c98`, sentry increment 2 `8673cf28`, codegen `a780c0ff`, version bumps). version.json conflict resolved to origin's newer build metadata; convex codegen re-run from the merged tree (no drift); merged tree deployed to staging `dev:sincere-avocet-927` (schema + new `procedural_bundle*` indexes validated).
- Merge-tree FULL vitest (first ever on the programme tree): 8384 passed, 2 FAILED in `roundQAEstateOps.test.ts` — pre-D9 tests closing tickets without a note → T8: tests updated to the documented contract WITH the negative assertion added (bare close rejected). Committed and pushed `cf17eb73..27661a71`.
- `production-deploy.yml` GREEN at `27661a71`: Convex backend `grand-starfish-982` ✓, Vercel frontend ✓ (live `version.json` probed: sha `27661a71`, backend grand-starfish-982), Cloudflare mirror ✓, ping ✓. The D7/D9/F3/C11 fixes now reach production VIA THE NORMAL PIPELINE (continuity path superseded). `/qa/*` still refuse on production (staging-only harness boundary holds).
- CI: verified the five `ATRIUM_E2E_*` repo secrets ABSENT (upgrades the readiness record's UNVERIFIABLE) → SET with resolved staging values (first attempt accidentally uploaded a shell indirection string; ci1 failed fail-closed at the config guard before any browser — kept as evidence); workflow made self-contained (runner-built + runner-previewed staging frontend at localhost:4173; BASE_URL no longer a secret) `85a072f1`; ci2 (`atrium-20261224-ci2`) ran A–J GREEN: 70 passed / 0 failed / 5 gated — identical to r7 from a second independent environment; ledger export artifact retained; export copied to the owner evidence folder.
- D10 (surfaced by the ci2 log): signup rate-limit check was vacuous — `startRegistration` is an action (`ctx.db` undefined), the direct `checkRateLimit` call threw on every request and the catch silently allowed it. Fixed via `internal.securityHelpers.consumeRateLimit` (the helper that existed for this), fail-open catch preserved, 3-assertion regression suite added.
- Vega: untouched, never executed. Draft files 0 diffs since `4dee49a7`.

## 2026-12-28 — Pink-kite Path B step 1: full env set completed, Brevo breVosend key wired, REAL signup-verification emails SENDING on the cutover target

- Owner unblocked the pink-kite project by accepting the org invite (PracticePro Systems Nigeria Limited) and provided the prod deploy key + the NEW Brevo account's RESTRICTED key (`breVosend`, Transactional email: All; the 2026-12-27 key revoked; `woosh.dpdns.org` DNS-authenticated, sender `noreply@woosh.dpdns.org` verified, IP allowlist disabled for Convex egress). Round answer to the owner's three asks + env completion. Old deployment `grand-starfish-982` byte-untouched (Path B freeze). Full record: `docs/audits/2026-12-28-pink-kite-brevo-env-and-live-send.md`.
- ENV AUDIT (the exact names): Brevo API key = `PracticePro_Vega_Mailer` (primary) → `BREVO_API_KEY` (fallback), read at `communications.ts:382`, `emailOps.ts:80`, `emailE2ETest.ts:148/211/489`, `debug_env.ts:44-45`; sender identity `BREVO_SENDER_EMAIL` (`emailRegistry.senderIdentity`); provider seam `EMAIL_PROVIDER`; domain `EMAIL_CONTACT_DOMAIN`; role overrides `EMAIL_{SUPPORT,BILLING,LEGAL,DPO,SECURITY,NOREPLY}_ADDRESS`; ops recipient `EMAIL_OWNER_NOTIFY_ADDRESS`. No SMTP-password vars exist — sends are `POST https://api.brevo.com/v3/smtp/email` with header `api-key`.
- PINK-KITE ENV: found 24/26 vars already present (owner's paste, 20 byte-identical); filled the two missing `CHAKRA_ACCESS_TOKEN1/2` spares byte-for-byte (`scripts/sync_convex_env.py compare|fill`, secrets never printed); replaced the revoked key with `breVosend` as `PracticePro_Vega_Mailer` (masked verify `…gfHG`); `SITE_URL` deliberately kept at `https://practice-pro-suite.vercel.app` (cutover-checklist item). Custody stores updated off-repo, 0600.
- BUG FOUND + FIXED on pink-kite: `FIREBASE_SERVICE_ACCOUNT_JSON` was hand-pasted wrapped in LITERAL quotes on BOTH deployments → strict `JSON.parse` in `pushNotificationsNode.ts` fails → every FCM push dies `INVALID_SERVICE_ACCOUNT` (push has been honestly broken). pink-kite cleaned + validated (project `practicepro-42178`, PEM ok, verified via `env get`); grand-starfish-982 left frozen per Path B — flagged for the owner (one-line fix when unfrozen).
- DEPLOY: current main `314b3ff` pushed to pink-kite prod (`curious-warthog-757.eu-west-1.convex.cloud`) — schema + all functions live; `convex.json` project field irrelevant under deploy-key auth; crons registered (no-ops on the near-empty DB); live app still on grand-starfish-982.
- LIVE TESTS (zero 401 / sender errors): direct `POST /v3/smtp/email` → **201** (messageId `<202612271809.23884732718@smtp-relay.mailin.fr>`, marker `PP-BREVO-SMOKE-1798394996907`); `GET /v3/senders` 403 = expected restricted-key scope; `emailOps:opsStatus` shows `apiKeySet` via `PracticePro_Vega_Mailer`, branded sender live, provider brevo; `myFunctions:sendVerificationEmail` (the REAL signup path) → `email_deliveries` row `sent`; the owner's concurrent real signup test produced three more `sent` rows (verification code + welcome + founder notify). The signup email pipeline is END-TO-END SENDING on the cutover target.
- OPEN: (1) enable Brevo transactional event tracking on the NEW account — per-message events 404 persistently (sends unaffected); (2) live-backend key decision — grand-starfish-982 still holds the OLD account key; if revoked, live signup emails fail until a dashboard paste or cutover; (3) grand-starfish FCM quote fix (frozen); (4) `support@` still 409-held; (5) pink-kite is NOT empty (≥1 firm + a test user) — migration design must be import-into-nonempty or clean-first; (6) cutover checklist: Vercel home + `SITE_URL` + `VITE_CONVEX_URL` agreement, convex ≥1.52.0 component item; (7) repos consolidation not started.

## 2026-12-30 — Offline-First Transformation, Stage 1: cold-boot reliability on web (real browser proof), PWA whole-shell priming, additive schema migrations, product-gate offline rule

- STAGE 1 EXIT CONDITION — PROVEN IN A REAL BROWSER, NOT ASSUMED: `tests/e2e/offline-cold-boot.spec.ts` runs against a PRODUCTION build served by `vite preview` with a non-existent backend baked in (nothing can ever be answered by a server). A provisioned profile primes the WHOLE shell (517/517 manifest resources) and renders the seeded workspace from local state; then a BRAND-NEW browser process with the same profile and the network dead before its first navigation gets the document FROM THE SERVICE WORKER and renders the seeded matter; a second cold boot still renders; an installed but never-provisioned shell, offline, honestly shows its signed-out state (no fake workspace); a 6-second settle check proves no gate remounts the workspace back to a splash after local hydration. Honest limits: the provisioned workspace is SEEDED through the app's own storage contracts (scoped cached-user record, bearer, durable IndexedDB snapshot) — not a live sign-in, because no isolated backend exists; this Chromium's network emulation leaves `navigator.onLine` true, so the boot-grace path is what ran — the device-offline branch is covered by the unit suites, not by this run. Screenshots: `docs/ui-audit/offline-cold-boot/`.
- ROOT CAUSE OF THE DEAD-NETWORK COLD BOOT (traced in the browser, not guessed): the auth layer's boot grace engaged and served the cached user at ~14 s, but `useProductSurfaceAccess` followed its ONLINE path (device reports online) and escalated its pending verdict to `unavailable` after 8 s — the product gate locked the cached workspace behind "Couldn't verify access" on every cold boot on a dead network. Fix: when the auth layer is serving the offline cache (`currentUser.isOfflineCache`) the hook applies the SAME offline rules (last server verdict → the cached user's demoted product) and never arms the online escalation; the flag clears the moment real server data arrives, so a live verdict always wins once Convex answers. Security unchanged (cached role demoted; a server rejection stays rejected offline).
- PWA WHOLE-SHELL PRIMING (B1): `vite.plugins.ts` `precacheManifestPlugin` emits `dist/precachemanifest.js` — EVERY emitted asset (hashed bundles AND lazy chunks), the entry HTML, CSS, fonts and the public static files (517 in this build) — and appends a per-build marker to `dist/sw.js` (the worker bytes must change for the browser to install the fresh worker). `public/sw.js` primes the manifest at install, serves static assets SHELL-CACHE-FIRST (the old handler looked only in the runtime cache, so a precached chunk that had never been fetched at runtime was re-fetched and failed offline), and prunes stale entries at activate — never against an UNKNOWN manifest. Three defects were found and fixed by the real run, each invisible to a static read: `importScripts()` after an `await` is rejected by Chromium (install stalled with nothing primed) → called synchronously at the top of the handlers; a second cache-busted import at activate returned nothing and the prune evicted 511 freshly primed entries → the set this worker primed is reused and the prune refuses an empty set; the relative `page.goto('/')` in my own test resolved against the config's default base URL — PRODUCTION — so the first runs probed the live site (read-only navigation + the test browser's own storage; nothing was written to production). All `goto`s are absolute now.
- SCHEMA MIGRATIONS (H2): `LOCAL_DB_VERSION` is 1 (five stores). The upgrade is now a version-keyed, ADDITIVE registry (`LOCAL_MIGRATIONS`, step N runs when an upgrade crosses from below N; never `deleteObjectStore`, never a lower version, every existing record preserved, each step idempotent so a re-run interrupted upgrade cannot throw). The starting version is read from the version-change EVENT — `fake-indexeddb` leaves the request property undefined, which made the loop compute NaN and skip every step (found by the new test, fixed). `tests/unit/localDatabaseMigrations.test.ts`: fresh open, an upgrade across a simulated future version with data in every store, re-run idempotency.
- HEADER (I1): the existing offline dot carries ONE `motion-safe:animate-pulse`; no banner, modal or second status component; reduced-motion users get none.
- PRE-EXISTING FAILURES ON MAIN, FIXED WITHOUT WEAKENING ANY GATE (verified by running the gates on the stashed main tree first): three time-bombed suites (`applications`, `courtOrders`, `fees`) pinned January 2026 as "the recent past" and failed once those dates drifted — their fixtures are now derived from today (`iso(±n)`) and the court-order deadline from the verified calculator itself, with every assertion's meaning preserved (105/105); `check-dark-contrast` counted 21 `!text-slate-*` overrides against a baseline of 20 — the stray `!text-slate-400` on BundleMode's reject button became the semantic `text-subtle hover:text-strong` (20/20, baseline untouched).
- BASELINE LEDGER (Part A3, measured): already implemented + verified this round — durable IndexedDB (v1, 5 stores, firm-scoped), durable queue with op states/backoff/dead-letter, durable snapshot hydration on every boot with fresher-wins, boot grace + demoted cached user, sign-out purge, SW shell priming (now whole-shell), packaged APK shell (`webDir: dist`, no remote `server.url`). Implemented, insufficiently tested — `scripts/offline_audit.py` is STALE (reports 0 sites; the tree has 474 `useMutation(` + 57 `convex.mutation(` call sites and 81 registered queueable names). Partially implemented — write-through persistence covers the registered mutations only; domain caching beyond the snapshot is not enumerated per domain. Not implemented — dependency-aware replay ordering, server-side conditional writes, LRU storage eviction, Capacitor Filesystem attachments, binary integrity. Requires a product/security decision — encryption at rest for legal documents on Android. Not run — any Android device test (no hardware in this environment).
- GATES (actually run on this branch): `npx tsc -p convex --noEmit` 0 · `npx tsc --noEmit` 0 · `npm run lint` 0 errors / 82 pre-existing warnings, UI-primitives ratchet held (2072) · `npx vitest run` 522 files passed / 3 skipped, 9624 tests passed / 3 skipped · `test:agent-system` 196 / `check:agent-system` 76 · `check-design-tokens` ratchets held · `check-dark-contrast` 20/20 (after the BundleMode repair) · `check-docs-consistency` ✓ · `audit-identity.py` ✓ · offline cold boot 1/1 in Chromium. Stage 1 is complete for the web/PWA; Stages 2–6 (complete persistence, mutation coverage, auth + sync, documents, final integration) follow in order — the Android device test (J3) is the one Stage 1 item blocked on hardware.

## 2027-01-01 — Offline-First Stages 2–5 core: dependency-aware replay, stable idempotency keys, backend reachability before attempts, protected LRU storage eviction, the mutation coverage matrix; Sentry visitor windows fixed for the Lagos day key

- DEPLOY BLOCKER FOUND AND FIXED (CI run 53214494183): the Sentry acceptance journey failed at 23:14 UTC and nowhere else — every visitor day key (walkInToday, visitDate) is a LAGOS day but its "T00:00:00" was parsed in the server's local zone (UTC on CI/Vercel), so for one hour a day a same-day pass read as future-dated / "not valid yet" at the gate. `visitDayStartMs` now resolves every day key to Lagos midnight wherever the server runs (mint anchor, verify window, gate check-in, portal pass, gate-log default day); a dead-zone regression pins 23:30 UTC = 00:30 WAT (same-day staff + walk-in passes live immediately and admit; the next Lagos day is still not valid yet). Sentry suites 55/55; roundSentry and the acceptance file derive their day keys from Lagos.
- MUTATION COVERAGE MATRIX (Part D1) — `scripts/offline_audit.py` REBUILT: it hard-coded an absolute sandbox root and an 11-name registry copy and reported ZERO sites on a tree with hundreds. It now reads `MUTATION_NAMES` live (13 names), scans every Convex call form across src/ — **591 sites in 177 files**: QUEUED 34, REGISTERED_DIRECT 2 (`myFunctions.updateItem` in ShortletOnboarding, `updateTaskStatus` in Dashboard), PRIVILEGED 48, CONNECTIVITY 34, UNCLASSIFIED 389 (the backlog, counted not hidden), ACTION_READ 84; 441 mutation sites without a visible handler within 6 lines (informational). Artifact `docs/offline-mutation-coverage.md`; `tests/unit/offlineMutationAudit.test.ts` pins registry parity, magnitude, one-class-per-site, the named direct sites and that the artifact is current. `--fail-unclassified` exists and is NOT wired into CI while 389 sites stand.
- REPLAY (Parts D2 / D4 / E1) in `useOfflineQueue.ts`: FIFO by creation (`orderReplayable`); `dependsOn` on the queue row — a dependent waits for its dependency without burning an attempt and is parked for attention when the dependency dead-lettered or conflicted (`dependencyVerdict`: go/wait/park); stable `idempotencyKey` on the row, reused across retries for `recordTrustTransaction` and `collectRentPayment` (the two server functions that dedupe by key — `IDEMPOTENCY_SAFE_MUTATIONS`); and every replay first verifies REAL backend reachability (`bundleMeta:getDeployedBundle`, 6 s budget) — an unreachable backend costs no attempts and defers one retry 15 s. The existing single-flight, cross-tab lock, conflict parking, auth parking and backoff are untouched. `tests/unit/offlineReplayOrdering.test.ts` (pure verdicts + order + wiring pins).
- STORAGE MANAGEMENT (Part H1) in `localDatabase.ts`: `listDocumentUsage` (size, LRU time, protection reason), `evictDisposableDocuments({ maxBytes | fraction, protect })` — least-recently-used over DISPOSABLE documents only; never pending mutations, conflicts, snapshots, `pendingEdits` documents, documents referenced by a still-pending queue operation, or the caller's protect set; `touchOfflineDocument` (LRU), `countLocalRecords`. No automatic eviction runs yet (cache-limit product decision open). `tests/unit/offlineStorageEviction.test.ts` (fake-indexeddb: protection reasons, budget and fraction eviction, LRU via touch, queue/conflicts/snapshot untouched).
- CI CAUGHT A STRICTNESS MISS in my own new test (run 53216440168: TS7006 implicit any in offlineMutationAudit.test.ts) which my local type-check hid behind a file-name filter — fixed, and the lesson stands: never filter tsc output. Sentry fixes, the rebuilt audit, replay and storage landed through the production writer; identity verified below.
- NOT DONE (honest): the 389 UNCLASSIFIED write sites still need reviewed classifications (Stage 3 continues); server-side conditional writes exist only for updateItem (expectedUpdatedAt) — other consequential updates have no optimistic-concurrency guard yet (Stage 4); documents/attachments (Stage 5) still carry no binary offline lifecycle; no Android device run (no hardware).

## 2027-01-02 — Offline-First Stages 3–5: the matrix fully classified and gated, the first dependsOn producer, server-side conditional writes for tasks, staged document uploads with integrity

- STAGE 3 — THE MATRIX IS COMPLETE (591 sites, 0 unclassified): every Convex write in `src/` now carries a reviewed decision with a reason in `scripts/offline_mutation_policy.json` (module rules, name overrides, one site override). QUEUED 35 · REGISTERED_DIRECT 0 · CONDITIONAL 147 (core records — queueable ONLY with a stable idempotency key or the base updatedAt + conflict detection; the explicit wiring backlog) · PRIVILEGED 48 · CONNECTIVITY 84 · ONLINE_ONLY 193 (operator actions, identity, telemetry, time-windowed visitor passes, financial workflow) · ACTION_READ 84. `python3 scripts/offline_audit.py --fail-unclassified` runs inside `npm run lint` — a new write path cannot land without a decision. The two former direct sites: the dashboard's "complete task from the feed" now queues through `useOfflineQueue` when offline (with the row's revision); ShortletOnboarding's `updateItem` is a reviewed ONLINE-ONLY site (a connected onboarding flow — `createFirm` first).
- STAGE 3 — THE FIRST REAL `dependsOn` PRODUCER: DataProvider's offline `updateItem`/`deleteItem` look up the still-pending `createItem` of the same record (`findPendingCreateDependency`, pure) and depend on it, so an edit of a record the server has not yet received waits for its create instead of dead-lettering on a missing row. `getPendingQueueSnapshot()` exposes the durable mirror for the lookup. Tests: pure lookup (earliest pending create; done/other-table/non-create ignored) + wiring pins.
- STAGE 4 — CONDITIONAL WRITES FOR TASKS (Part E2): `updateItem` had a server-side revision check; `updateTaskStatus` and `updateTask` had none, so a queued offline task change could clobber a colleague's newer edit. Both now take `expectedUpdatedAt` and call `assertTaskRevision` (convex/taskRevision.ts — pure, unit-tested: match passes; mismatch → CONFLICT; no expected revision = explicit opt-out; a row without a revision cannot be compared) BEFORE patching. The replay passes `baseUpdatedAt` for every `REVISION_CHECKED_MUTATIONS` name; `useTasks` and the dashboard attach the row's revision + pre-edit row. The pre-existing updateItem contract is untouched. REMAINDER (honest): other consequential updates (ledger entries, tenancies, properties) still have no server-side guard.
- STAGE 5 — STAGED DOCUMENT UPLOADS (Part F): `src/services/offline/offlineDocuments.ts` — a document is offline-available only when its BYTES are on the device: `stageDocumentForUpload` (bytes + SHA-256 + size + MIME + parent record; re-staging replaces by id), `verifyStagedDocument` (missing body / missing record / checksum mismatch / no checksum — never "looks fine"), `markStagedUploadStatus` (every transition persisted with attempts + error; restart resumes the recorded truth), `removeStagedUpload` (SYNCED only — a failed upload never destroys the document). Unsynchronised staged uploads are protected from eviction (`pending_upload`). NOT DONE: the upload replay itself (storage URL → PUT → mutation) — staged documents show as "waiting to upload" and survive restarts; Capacitor Filesystem not adopted (no measured need). Tests with fake-indexeddb + Web Crypto: 6/6; eviction 6/6.
- Sandbox note: `work/repo` was found rolled back to its old snapshot at the start of this round (the stale audit that reports zero had returned) — re-synced to origin/main before any edit; nothing was lost.

## 2027-01-02 — Offline-First Stages 3–6, continued: the Vega court process is queueable with its real guards; the staged-upload replay is wired

- THE FIRST CONDITIONAL MODULES ARE QUEUED: `useApplications`, `useCourtOrders`, `useFees` queue when offline through the REAL hooks — `recordApplication` / `updateApplicationStatus`, `recordCourtOrder` / `updateOrderStatus`, `recordFeeEntry` / `markFeeEntryPaid` joined `MUTATION_NAMES` (19 names). Every guard the brief requires is in place and PROVEN through the hooks themselves (`tests/unit/offlineCourtProcessWiring.test.tsx`, 9 cases): the create's idempotency key is generated ONCE before queueing and rides both the args and the queue row (a caller's key is reused verbatim; replay reuses it); a record whose matter is still a pending create depends on it; the status transitions queue with no key because the server's `fromStatus` stale-state guard rules at replay (and `markFeeEntryPaid` leans on the server's already-paid refusal — no double settlement); the court-order deadline is composed by the SAME verbatim engine offline and online (`composeDeadline`, extracted and shared); naira → kobo offline as online; the toasts say "saved offline — will sync/record on reconnect" and never that the record exists; online, nothing is queued. The three `record*` names joined `IDEMPOTENCY_SAFE_MUTATIONS` (their servers dedupe on `idempotencyKey` — pinned in the applications/courtOrders/fees suites already). Matrix: QUEUED 48, CONDITIONAL 141 (down from 147), 0 unclassified.
- THE STAGED-UPLOAD REPLAY IS WIRED (Part F): `uploadStagedDocumentOnce` — integrity first (a tampered or missing body is FAILED for review and never uploaded), `generateUploadUrl` minted at upload time with the current session (never persisted), bytes → `storageId` (the existing `uploadBlobToConvex`, 2-minute budget), the record committed through the ONE record writer (`createItem` into the record's OWN table with `file.storageId` — the parent's table only says where it hangs), then `synced`. Idempotent (synced never re-uploaded; an in-flight row is left alone), restart-safe (`resumeInterruptedUploads` resets a row left `uploading` by a closed process), parent-aware (a staged document whose parent is still a pending create waits for a later pass). The flush rides the replay pass AFTER the mutation replay so parent creates land first; it respects Manual/Low-Data; a failure never breaks the replay. Two defects my own tests caught before ship: the synced write overwrote the attempt counters from a stale snapshot (now re-reads the row), and the commit went to the PARENT's table (now the record's own table, default `documents`). Tests 11/11 + 2 wiring pins. Known limit, documented: a crash after the storage POST but before the commit can leave an orphan blob on the retry; `LocalDocumentManager` does not yet stage when offline — the next producer.
- Sandbox note: `work/repo` was found rolled back to its old snapshot again at the start of this round — re-synced to origin/main before any edit; nothing was lost.

## 2027-01-02 — Offline-First, next round: tenancy revision checks, the matter lifecycle queued, the first real staging producer

- STAGE 4 REMAINDER, TENANCY: `renewTenancy`, `endTenancy` and `transferTenant` had ONLY status guards (`status === "active"`, "already ended") — a queued renew replayed after a colleague's concurrent change would silently overwrite their lease terms. All three now take `expectedUpdatedAt` and run the ONE shared guard — `convex/rowRevision.ts → assertRowRevision("tenancy", …)` — after the status check and before any write; `TenancyLifecyclePanel` passes the row the user actually saw in all three flows. The task guard (`taskRevision.ts`) delegates to the same code, keeping its name and message. `tests/unit/tenancyRevisionGuard.test.ts` (pure matrix + source pins, 17 with the task guard).
- MATTER LIFECYCLE QUEUED: `closeMatter` / `reopenMatter` / `archiveMatter` / `restoreMatter` through the REAL `useMatters` when offline (registry 23 names) — no idempotency key, because the server's own state machine rules at replay (the transition graph, already-closed / already-active returns, the already-archived refusal), so a replay can never overwrite a concurrent change; credentials never ride the queue; "saved offline — it will sync when you reconnect". `tests/unit/offlineMatterLifecycleWiring.test.tsx` (5 cases through the real hook; online nothing is queued). Matrix: QUEUED 56, CONDITIONAL 136 (from 147 at the start of the day), 0 unclassified.
- THE FIRST REAL STAGING PRODUCER: `LocalDocumentManager` — copying a file to a matter while offline now STAGES it (bytes + SHA-256 + the parent matter + the document record to create, `recordTable: 'documents'`) and says "saved on this device — it will be uploaded to <matter> when you reconnect"; the upload replay (last round) uploads and commits it once online, after the matter's own create if that is still pending. Online, the copy path is byte-identical. Pinned in `offlineDocuments.test.ts`.
- REMAINING (honest): more CONDITIONAL modules to wire (properties, notes, proceedings, Sentry leads); ledger/property updates without a server-side revision guard; the tenancy lifecycle operations themselves are not queued yet (confirm-heavy flows — a later round with their own real-hook tests); no Android device run (no hardware).
- Sandbox note: `work/repo` was rolled back to its old snapshot again between messages — re-synced to origin/main before any edit; nothing was lost.
