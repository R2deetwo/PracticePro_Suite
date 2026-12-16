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
