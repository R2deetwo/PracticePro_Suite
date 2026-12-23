---
skillKey: procedural_bundle_planning
name: Procedural Bundle Planning
description: Plans the complete court-document bundle for a proceeding — required/conditional documents, dependencies, filing order.
domain: litigation
jurisdiction: NG
product: vega
status: tested
version: 1
changelog: 2026-12-24 Procedural Bundle Intelligence (VEGA): registered as the reusable planning skill over legal/proceduralBundle.ts + agent-system/bundleReview.ts.
triggers: document bundle, bundle of documents, bundle of processes, full set of documents, complete set of documents, all the court documents, commence an action, file the case, originating process pack, writ bundle, court process bundle, draft the whole case, plan the bundle
taskTypes: document_production, matter_advice
requiredContext: 
references: knowledge-reference, procedures-workflows
templates: templates-vega
tools: plan_document_packet
requires: 
conflictsWith: 
outputShape: A bundle overview: proceeding type, required/conditional/optional documents with dependencies, filing vs production order, missing information, honesty banner.
qualityProfile: 
limitations: The planner covers the proceedings registered in legal/proceduralBundle.ts — appeals, enforcement and tribunals are refused, never improvised. | Bundle rules are registered per court: courts without a register entry degrade to unverified requirements that counsel must confirm. | The bundle review is deterministic: it catches structural and cross-document defects, not the merits — counsel judges the case.
humanReviewRequired: true
---

# Procedural Bundle Planning

## Procedure

1. Run the deterministic bundle planner (legal/proceduralBundle.ts) on the objective, the court and the facts: it decides the proceeding type, the required/conditional/optional documents, the dependencies and the production vs filing order — the list comes from the engine, never from model memory.
2. Call plan_document_packet with the planner's documents in the planner's PRODUCTION order, carrying each document's purpose, its rule basis and its verification level. Ordinary (non-proceeding) jobs still use a plain packet — the planner upgrades only what it maps to a registered proceeding.
3. Surface the honesty banner verbatim: a bundle certifies as partially_verified at best until counsel confirms the instrument-identified provisions against the current instrument; where the court has no registered bundle rule the banner says NOT verified.
4. Never silently drop a required document because it is inconvenient to produce — an exclusion is a recorded lawyer decision with a reason, and the bundle review flags any required exclusion as critical.
5. An ex parte route is the lawyer's decision: the planner records it as requiring approval and never auto-selects ex parte because a matter feels urgent.
6. Collect the plan's missing information (parties, reliefs, chronology, exhibits, witnesses) before drafting; every document draws from the ONE shared process context, and the bundle-level review runs after drafting — counsel signs off the whole bundle, never one document in isolation.
