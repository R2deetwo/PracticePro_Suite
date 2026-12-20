---
skillKey: court_rules_compliance
name: Court Rules Compliance
description: Deterministic court-rules, deadline and compliance checks with citations from the live engines.
domain: litigation
jurisdiction: NG
product: vega
status: tested
version: 4
changelog: 2026-12-20 initial registry entry (skill-driven architecture Phase 2); Phase 1 (matching engine) added the statute-barred limitation trigger; Skills Upgrade Phase 3 added the ready-to-file trigger; Skills Upgrade completion: §1.4 denylist replaced the generic single tokens compliance/deadline/filing with the phrases compliance check / deadline to file / filing window (spec §1.5).
triggers: court rules, compliance check, deadline to file, limitation, filing window, service of process, jurisdiction, out of time, rules of court, statute barred, ready to file
taskTypes: compliance_check, matter_advice, general_question
requiredContext: 
references: knowledge-reference, procedures-workflows
templates: 
tools: run_legal_compliance_check, check_sc_filing_window, compute_frep_timeline
requires: 
conflictsWith: 
outputShape: Deterministic findings with statutory/rule citations plus a plain-language next-action summary.
qualityProfile: court_process
limitations: Verified CPR windows exist only for the Supreme Court, Court of Appeal, Federal High Court, Lagos and FCT — every other court returns verify-notes that must be disclosed. | safeStop findings are non-negotiable and must be surfaced, never softened. | Rule numbers come only from the engine output or the retrieved Rules & Forms corpus — never from model memory.
humanReviewRequired: true
---

# Court Rules Compliance

## Procedure

1. Call run_legal_compliance_check with the matter's court, filing state and dates. Treat its output as the deterministic baseline: rule numbers, windows and safeStop findings come from the engine, never from memory.
2. For filing-window questions, also run check_sc_filing_window and compute_frep_timeline when the matter is Supreme Court/Appellate or FREP-bound; quote the returned windows with their statutory basis.
3. Cite each finding exactly as the engine returned it (rule + section). If the engine marks a court unverified or returns verify-notes, say so explicitly and name the court whose rules are not covered.
4. Never soften or omit a safeStop finding; recommend the corrective step the engine proposes and ask the user to record it in the matter.
5. When the Rules & Forms corpus was retrieved for this turn, prefer its verified provisions as anchors and disclose their verification status.
6. Close with the concrete next action (file before X date, serve within Y days) and offer to create the task or calendar event.
