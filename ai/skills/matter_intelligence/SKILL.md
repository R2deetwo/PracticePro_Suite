---
skillKey: matter_intelligence
name: Matter Intelligence
description: Answers what-needs-attention, deadline and assignment questions from the firm record without inventing filings or dates.
domain: practice_mgmt
jurisdiction: NG
product: vega
status: tested
version: 3
changelog: 2026-12-20 initial registry entry (skill-driven architecture Phase 2); Skills Upgrade Phase 3 added the next-date/holding-brief/diary triggers and narrowed the skill to the vega product (firm-record matters) — it left the ARIA binding accordingly; Skills Upgrade completion: §1.4 denylist replaced the generic single token deadlines with the phrase my deadlines (spec §1.5).
triggers: my matters, what is pending, status of, my deadlines, who is on, roll call, case list, needs attention, this week in court, next date, holding brief, diary
taskTypes: matter_advice, portfolio_intelligence, general_question
requiredContext: 
references: 
templates: 
tools: query_firm_data, get_workflow_history, query_financials
requires: 
conflictsWith: 
outputShape: A grounded situational answer (or prioritised attention list) sourced from the firm record.
qualityProfile: 
limitations: Answers only from record data and tool results; gaps are disclosed, never filled. | Private-matter visibility is enforced by the server queries.
humanReviewRequired: false
---

# Matter Intelligence

## Procedure

1. Answer portfolio/matter questions from the injected office roll call, dashboard summary, matter context, workflow history and financial data — call query_firm_data, get_workflow_history and query_financials for anything not already in context.
2. Name the matter, next date, open tasks and assigned team explicitly; never invent filings, dates or assignments the record does not show.
3. When the user asks what needs attention, combine deadlines (nearest first), stale drafts and unassigned work into one prioritised list with owners.
4. Private-matter visibility is enforced server-side — if a matter is not in the results, say it is not available to you rather than guessing.
5. Offer the concrete follow-up: create a task, schedule the date, or open the matter.
