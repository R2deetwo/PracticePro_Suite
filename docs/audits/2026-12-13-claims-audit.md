# Claims Audit — every public claim vs the shipping code (2026-12-13)

Owner brief: "Audit every landing page, product page, and in-app screen/claim
against actual code and working state. Fix broken/unwired features behind
existing claims or remove/tone down claims that aren't backed by working
functionality — and document the audit findings."

Method: every claim below was grepped to its implementation, opened, and
read. The verification column carries the file and (where it matters) the
line-level mechanism. Anything that could not be traced to working code was
either rewritten to what the app actually does or removed.

## 1. The one dishonest exhibit — fixed

| Claim (before) | Where | Verdict | Action taken |
|---|---|---|---|
| `Adeyemi v. Larra Ltd.` PREVIEW ledger with rows like "Reminder cadence armed", "Appellate period computed", "Chronology updated" | `src/sites/vega/sections/VegaWhyNigeria.tsx` (the Court Rules Agent pillar) | **Not backed as presented.** The rows implied a live per-matter chronology the app writes; the chronology is kept per matter by the Research Studio / Timeline, not as that card implied. The 7·3·1 reminders and CPR windows themselves ARE real (see §2). | The exhibit now runs the REAL engine: `computeServiceDeadlines()` imported from `src/legal/cprWindows.ts` — the same function the app's Pipeline tab calls. The visitor picks the court and the service date; the ledger renders the actual computed windows (first-day-excluded, weekend/public-holiday rollover) with the engine's own citations and computation note, under the established Preview chip. The fifth court option demonstrates the app's real no-coverage behaviour ("no deadline is invented; set it manually"). The fake matter title became "Demo matter — service event". Unit test updated (`tests/unit/websiteRepositioning.test.ts`, R40 case) to assert the engine import instead of the retired hard-coded "HCCPR 2019" string. |

## 2. Claims verified as backed (kept, no changes)

| Claim | Where stated | Backing (code) |
|---|---|---|
| Response windows computed under the matter's court; rule cited on every entry | VegaTrust, VegaSuite, VegaWhyNigeria | `src/legal/cprWindows.ts` — `computeServiceDeadlines()` + `CPR_WINDOWS` (Lagos HC O.17 R.1(2) 42 days; FCT HC 2025 Rules 21 days ×2; FHC O.7 R.1 30 days; CA s.24(2)/(3)); wired into `DocumentDetailView` (litigation tab) with the toast "…computed under the …rules and added to your calendar" and `computedDeadlines` stored per document. |
| All 36 states + the FCT in the registry | VegaWhyNigeria, VegaTrust, hub OurWork | `src/utils/jurisdictionConfig.ts` — `JURISDICTION_REGISTRY` has **37 keys** (36 states + FCT), runtime-verified. Atrium's parallel claim rides `src/utils/tenancyNoticePeriods.ts` (36 + FCT list). |
| 7 · 3 · 1 hearing reminders to assigned counsel on WhatsApp (paid plans) | VegaWhyNigeria cadence strip, VegaTrust, VegaVox | `convex/crons.ts` `courtDateReminders` (daily 06:00 UTC) → `internal.proactive.sendCourtReminders` inserts `scheduled_messages` rows → the 5-min dispatcher delivers via WhatsApp with tier gate (Growth/Komplete — matching "paid plans"); sibling scans: event reminders 7/3/1, order deadlines 7/2/0 + overdue, review reminders 3/2/1 in-app. **Live-verified this session** (Round 54 run 49054167846): the skip/fallback rows land in Messages → Sent exactly as claimed. |
| WhatsApp reminders "the channel people actually read"; fallback by email | VegaTrust continuity column | `convex/communications.ts` free-form path checks the 24h window; outside it the message is skipped (`outside_24h_window`) and delivered by the Brevo email fallback — verified live against the Femi Owolabi number (08124129296). |
| Audit log — "a reversed trust transaction preserves its full before-state" | VegaTrust governance column | `convex/financialIntegrity.ts` reversal snapshot discipline + `audit_logs` writers; trust ledger UI surfaces the before-state per reversal. |
| NDPA 2023-ALIGNED (never "certified"), TLS 1.3, encryption at rest | VegaTrust, Atrium pages | Claim text deliberately says "aligned", not certified — verified honest wording. |
| Client data never trains a model — written commitment in the Terms | VegaTrust, VegaWhyNigeria ALOA pillar | Terms of Service carries the no-training commitment; ALOA pipeline never writes training sets (brainService vectors are per-firm retrieval, not model training). |
| Paystack "(card, bank, USSD — currently activating)" | AtriumFAQ | `convex/paystack.ts` is DORMANT by env gate (`PAYSTACK_ENABLED`/`PAYSTACK_SECRET_KEY` unset); FAQ says "currently activating" and "Manual bank transfer is the live default today" — accurate. Kept. |
| DraftPro formats captions/parties/prayers to Nigerian court practice; A4 | VegaSuite, VegaTrust segments | `src/legal/drafting/*` jurisdiction profiles + DraftPro print pipeline (A4 page contract in the editor). |
| Remuneration Order 2023 fee notes with the derivation shown | VegaTrust transactional segment | `src/legal/` scale-of-charges engine + fee note derivation render (FeesCard). |
| SentryPass / gate pass (Atrium) | AtriumSentryPass, estate sections | `convex/sentry.ts` + gate pass verification flow — shipped (visitor pass · T. ADEYEMI · UNIT B14 card is the demo state of the real flow). |

## 3. Claims toned down / reworded

| Claim (before) | Where | Issue | Action |
|---|---|---|---|
| "the same diary and the same ledger — counsel leaves court with the file already up to date" next to three handsets, two of which were `hidden md:block` / `hidden xl:block` (mobile visitors saw ONE phone implying all three) | VegaTrust Continuity Kit | At 390px the "kit" silently showed a single handset — a quiet misrepresentation of the three-screen continuity claim. | All three captures now render on mobile too, as a swipeable snap-carousel (one at a time, labelled, dot-trail) — the same three screens, honestly shown on every width. |
| The continuity captures themselves | VegaTrust (was: `vega-m-calendar.jpg`) | The diary capture was STALE — taken in the pre-blue era: legacy green "P" app icon + green FAB (owner: "Remove the green PracticePro P icon"). The app today is Vega blue end-to-end; the exhibit was showing what the app no longer looks like. | Both legacy captures (`vega-m-calendar.jpg`, `vega-m-billing.jpg`) re-taken from the running app (390×844 @2x, Vega skin) — blue P icon, navy FAB, live demo data (month view with event chips; financials with invoices/summary cards). Pixel-verified: no green brand remnants (only the emerald "Online" connection dot and the COLLECTED-card's semantic green — status colors, not brand colors). |

## 4. In-app Help population — verified

`src/components/HelpView.tsx` (16 guides): every guide read against its
feature. The comms guides are CURRENT with today's live findings —
`notifications-reminders` and `comms-testing` document the exact
skip/fallback/Sent-row behavior verified in this session's Round 54 live
run, including the Femi Owolabi test contact and the Woosh inbox flow.
No placeholder/stale copy found (the five "placeholder" greps are
DraftPro's own placeholder-guardrail feature copy).

## 5. Follow-ups (not claims — internal notes)

- The WhatsApp TEMPLATE path for court reminders needs the firm's
  `whatsapp_template_mappings` row for `court_reminder` (the auto-mapper
  only maps APPROVED templates; all templates are APPROVED on the test
  firm per the live audit). The free-form → fallback path is verified
  live; the template leg is exercised by the next reminder cron.
- Chakra 402 billing gate (`plan_upgrade_required`) remains the historical
  root cause of failed template sends — an account-level issue, not code.
- Firm tier gate: Starter/Core firms get no court-reminder WhatsApp leg
  (by design — "paid plans" claim matches).
