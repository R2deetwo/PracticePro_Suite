# Changelog

User-facing notes on what shipped. One line per thing that matters to people using PracticePro. Engineering detail lives in `docs/worklog/` (monthly) and commit history.

## Unreleased (on main, next APK build)

- **The dashboard now tells you what needs your attention** — instead of a wall of statistics, Vega/Atrium/Komplete opens on an ordered "Needs attention" list built from your own records: overdue tasks, hearings in the next 7 days, matter review reminders, overdue invoices and service charges, pending estate-operations items, and the practice-intelligence findings that used to live only inside ALOA. Each row says why it ranks where it does and what to do next, generated insights are clearly marked (and dismissible), and every figure respects your role — a paralegal sees their own work, an owner sees the firm's. Ask ALOA/ARIA "what needs my attention?" and the assistant reads the very same list.

- **DraftPro grew a real review layer** — lawyers can now track changes, leave margin comments, redline-compare two drafts, run find-and-replace that respects the text, add footnotes, and walk a pre-finalisation checklist before signing out a document. DOCX imports keep their images and tracked edits intact, the page preview mirrors the real print layout (measured, not guessed), and a stale editor session no longer risks overwriting a document that changed on another device.

- **Workflow Intelligence & Orchestration** — the automation engine now runs on a workflow event backbone: matters fire events as they change stage, blueprint tasks are orchestrated with state-aware templates, leads convert atomically, and 16 new rule triggers are available. ALOA/ARIA can propose workflow actions in chat — but a human always approves before anything state-changing executes (the AI approval boundary).

- **ALOA/ARIA messages no longer vanish** — every assistant reply now has a persisted turn lifecycle: in-flight text survives app switches and reloads, a failed send keeps its error card and can retry durably instead of disappearing, conversation history updates live without a manual refresh, and the "still working" notice is honest about how long the assistant actually waits. Closes the long-running "messages never appear" defect class.

- **Documents you can actually read in-app** — the expanded document reader now renders images and DOCX files (not just PDFs) through one shared preview surface, with the same version history and viewer controls.

- **A Modern workspace shell (opt-in)** — switch your account to a tabbed workspace: records open in their own tabs (pin them, drag to reorder, restore recently closed), a searchable app launcher replaces menu hunting, and a split compare pane puts two records side by side. Works on desktop and phone; the Classic shell remains the default and both share the exact same views, data and permissions.

- **Estate Operations cadence (Atrium & Komplete)** — the new Operations view runs recurring PM/FM/CSO duty checklists per estate (weekly, monthly, quarterly, annual) with one-tap task dispatch, per-estate ticks that persist, and PM/FM/CSO contact cards. Estate contacts can be tagged with operational roles, and tagged contacts can be published to the residents' portal as an Estate Directory.

- **Pre-listing hygiene hardening** — every live credential was removed from the repo (the archived GitHub PAT, two Convex dev-deploy keys, a hardcoded token fallback in a script; rotation of the PAT and both dev keys is the one remaining owner action before any external listing), real personal data was scrubbed from worklog records and demo fixtures, five marketing screenshots that contained real customer records (names, phones, bank details) were removed from the site's portfolio, and stray scaffolding from other environments (.zscripts, Replit files) was deleted. No feature changes; all gates and the full test suite pass unchanged.

- **The repository is now `PracticePro_Suite`** — the GitHub repo was renamed from `PracticeProVEGA` (old links redirect automatically, so existing clones, release URLs and the in-app APK updater keep working). The README, docs index and release tooling now point at the new name, and 850+ outdated documents and stale artifacts (old audit/remediation reports, the docs archive, old audit screenshots, sandbox image dumps tracked by mistake) were removed — the engineering worklog remains the permanent history.

- **The Legal Ingestion Engine is now inside the Founder app and runs by itself** — the Nigerian legal-corpus crawler (judgments, statutes, SEC regulations, INEC guidelines…) no longer needs a laptop or the Python CLI: an in-Convex worker runs every 15 minutes, and the Founder app's new **Ingestion** view (More menu) is the control room — ON/OFF toggle, Run Now, per-source enable/disable, add-a-URL, corpus/queue stats, coverage gaps and the live audit feed. Turning it on seeds the six authoritative sources automatically; PDFs are honestly deferred to the desktop tool. The Python ingester remains fully compatible.
- **Founder signup tab hides once the platform has a Founder** — the server always refused post-bootstrap signups; now the login screen stops advertising them too (verified closed on production).

- **The Units tab is now a work-first console** — the wall of red cards is gone. Each unit is one quiet row: a health dot (● Action · ◐ Watch · ● OK — hover for the reasons), the resident, the lease state (with "+Nd overstayed" in red) and compact arrears tokens ("SC 13 · MV 3"). An attention bar answers "what needs me today?" in one sentence — Review → jumps straight to the first unit that needs action — and the list sorts attention-first by default. Filters (status + Action/Watch), search, group-by (floor/type/occupancy/health) and a calm Cards view (with a detail drawer) scale the same page from 4 units to 400; your Console/Cards choice is remembered on your account. Every action from the old card (receipts, demands, notices, tenancy ledger, billing strips, eviction workflow, edit, share, archive/restore) is re-homed in the row's expandable detail band — same hardened mutations, same audit trail, zero backend changes. Keyboard-first: ↑/↓ move, Enter expands, Esc collapses, / searches — press ? for all shortcuts.

- **Starter document templates, seeded from your Blueprint** — picking your practice areas (or portfolio composition) now also pre-fills matching document templates: a Civil Litigation firm gets a demand letter, a witness statement on oath and more; a residential portfolio gets a tenancy agreement, rent demand notice and notice to quit. Every template uses fill-in placeholders that auto-fill from the matter and firm. Existing templates are never touched; re-running the Blueprint only adds what's missing. Manage them under Settings → Firm Configuration → Templates.
- **Templates tailored to your state** — state-aware templates (demand letters, court documents, tenancy agreements) are pre-filled with your state's High Court caption and Civil Procedure Rules, and the template name says which state it was drafted for. Lagos firms additionally get the Pre-Action Protocol compliance letter required by the Lagos High Court Rules 2019. Change your primary state later and re-run the Blueprint to get the new state's variants alongside the old ones.
- **AI drafts follow your workflow track** — when you draft for a matter that runs on one of your blueprint sub-category tracks (e.g. "Debt Recovery (Undefended List)"), the drafting AI is told your firm's stages and standard processes for that track, so drafts match your procedure instead of a generic one.
- **"How should you appear in correspondence?" moved to setup** — the optional role + legal-form card no longer interrupts account creation; it now appears in the setup wizard right under your firm name, where the rest of your workspace identity is captured.
- **Automation rules actually run now** — the "Your Rules" you build in Settings → Firm Configuration → Automations execute automatically: the instant a matter is created or changes stage, a lead/event/document arrives, and every morning for overdue invoices, overdue tasks and matters nobody has touched after 24h. Each rule fires once per record (never twice, never daily spam), message actions go out through Scheduled Messages with unsubscribe + opt-out protection, task actions land in the assignee's list, and every rule card shows "fired N times · last …" so you can see it working. Document-generation actions generate the document for registry-backed types (demand letters, notices and other registered templates); anything without a registered template is honestly labelled "not yet automated" instead of silently doing nothing.
- **Automation ideas from your Blueprint** — the Automations tab now suggests rule ideas drawn from the practice areas in your Practice/Portfolio Blueprint.
- **Re-run your Blueprint anytime** — Settings → Help has a "Re-run Practice/Portfolio Blueprint" action (also on the blueprint card in Firm Configuration). Re-running only adds what's missing — existing workflows, categories and checklists are never touched.
- **Update refresh no longer wipes your settings** — the "refresh to update" flow used to clear saved preferences from the device, which made the "You're all set!" toast reappear after every update and made the AI ask for your API key again like the first time. All of that data now survives updates, and the setup-checklist dismissal is stored on your account so it also survives reinstalls and new devices.
- **AI API key syncs to your account** — enter your Gemini key once; it now survives app updates and follows you to new devices. Settings → Agents shows whether the key is saved to your account, and the document indexer's key prompt saves the same way.
- **Automated messages are labelled honestly** — a scheduled rent/service-charge message in a resident's thread now shows an "Automated" tag (with the workflow and step that sent it) instead of a misleading "Replied"; there's a matching Automated filter in the inbox.
- **Upcoming automation preview** — Messages → Scheduled now shows a 14-day "Upcoming" projection of what the automation engine plans to send, before it sends it.
- **Push notifications for automated messages** — residents get the same notification-shade push for automated messages as for personal replies, and the team gets one daily digest notification per dispatch run ("Automation sent 12 messages" / "3 of 15 failed") that deep-links to the Scheduled tab.
- **Refund requests (30-day money-back guarantee)** — the guarantee on annual plans is now a real in-app flow: request a refund from Settings → Billing & Plans, track its status, and withdraw it while pending. The founder reviews every request in a new Refunds view of the founder app; refund money moves manually via Paystack with a full audit trail. Terms of Service §12.3 now matches the guarantee (was: "non-refundable").
- **Design tokens** — the app's colors now flow through a semantic token layer; first components migrated with zero visual change, and CI now blocks new uses of the inconsistent `gray` palette.
- **Tenant Portal refactor** — the residents' portal was re-architected internally (16 focused modules instead of one 4,526-line file). No feature changes; faster, safer iteration.
- **Backend error visibility** — payment, messaging, and automation failures are now recorded in a queryable error log the founder can inspect, not just console output.
- **Repo cleanup** — 47 historical specs/audits archived to `docs/archive/`, sandbox dumps untracked, docs index added.

## v1.0.612 — 2026-09-14

- Push notifications round 2: founder gets signups, maintenance-status, and support-thread pushes; notification tray icon fixed (real app icon instead of the generic "i" badge).

## v1.0.611 — 2026-09-14

- **Smart push notifications**: messages arrive with the actual text preview (not "you have a message"), routed into Messages / Tasks / Signups channels, grouped one-row-per-conversation with unread counts, no duplicates while the app is open.

## v1.0.610 — 2026-09-13

- One-click password reset links (no recovery-code detour), chat identity + scroll fixes, floating back-to-top, scheduled-tab layout fixes.

## v1.0.608–609 — 2026-09-13

- Recovery-key UX, FCM payload 400 fix, privacy-policy naming, chat auto-scroll, complete automation template library.

## v1.0.570–607 — 2026-09-08 → 09-13

- **Automation & Dispatch Engine** (replaces Scheduled Messages): pre-built workflows (rent, service charge, lease expiry, rent review), per-firm toggles, live queue with pause/resume/cancel, hard no-duplicate guarantees, payment-proof suppression (hold on upload, cancel on approval, resume on rejection).
- Automated emails now carry the firm letterhead, an unsubscribe link, and "Powered by PracticePro Systems".
- WhatsApp template fixes end-to-end (Meta-approved templates actually sending), message-type mappings, test-send diagnostics.
- Messaging overhaul: one inbox (team + client/tenant + system), one composer, honest send results, resident auto-fill, Outbox.
- Founder app account recovery — including the forgot-which-email path.
- Estate Community (amenity booking, bulletin, service-provider directory), VMS gatehouse SOPs, Visitor Portal with 6-digit access codes.
- Login-code reliability fix (the "every code rejected" outage), Aloa authentication fix, Messages false-"sent" fix.

## v1.0.564–569 — 2026-09-05 → 09-08

- APK update channel repaired (stable signing key restored — updates install cleanly again).
- Observability round: backend `error_events` table + Sentry relay, RUNBOOK, backup/restore drills.
- Round-18 identity hardening (session-verified callers across portal + notification endpoints).

## v1.0.563 and earlier — through 2026-09-05

- PracticePro VEGA launch series: Vega (legal practice management with ALOA), Atrium (property management with ARIA), Komplete bundle, DraftPro legal word processor with citation tooling, client & tenant portals, trust accounting, service-charge monitoring, billing monitor, retainer billing, Paystack payments with webhooks, Brevo email, WhatsApp via Chakra, Estate Community, Practice Profile Engine (curated workspace blueprints), Unified Messaging, Sentry-pass visitor management.
