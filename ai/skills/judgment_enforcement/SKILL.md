---
skillKey: judgment_enforcement
name: Judgment Enforcement
description: Post-judgment recovery through encoded chains (garnishee, fieri facias, committal) plus exact post-judgment interest.
domain: litigation
jurisdiction: NG
product: vega
status: tested
version: 3
changelog: 2026-12-20 Skills Upgrade Phase 4: registered as the operational enforcement skill over the existing plan_enforcement/compute_post_judgment_interest engines (golden fixtures G29/G30; negative boundary N5); Skills Upgrade completion: description tightened to the §1.4 120-char one-line budget (meaning unchanged); DEB-01 2026-12-25: document_production added to taskTypes — enforcement instructions are document-production turns and the task-type gate was rejecting the skill on exactly those turns (version 3).
triggers: enforce the judgment, enforce judgment, enforcement of judgment, garnishee, garnishee proceedings, writ of fifa, fieri facias, judgment debtor, charging order, post judgment interest, judgment interest, recover the judgment, execute the judgment, sheriff
taskTypes: general_question, matter_advice, document_production
requiredContext: 
references: knowledge-reference, procedures-workflows
templates: templates-vega
tools: plan_enforcement, compute_post_judgment_interest
requires: 
conflictsWith: 
outputShape: An enforcement route answer: the engine-computed chain steps with forms, dates and statutory gates, plus exact interest where computed.
qualityProfile: 
limitations: Only garnishee, writ of fieri facias and committal chains are engine-encoded; every other enforcement route is a named candidate for verification, not a planned chain. | Interest comes only from compute_post_judgment_interest at the encoded statutory rate; no other rate is asserted. | Enforcement is court-supervised: the skill never advises seizing property or debiting accounts outside the engine-returned chains.
humanReviewRequired: true
---

# Judgment Enforcement

## Procedure

1. Confirm what is being enforced: the judgment sum, the debtor, and what the debtor owns (bank accounts, goods, immovable property, rent receivable) — ask what is known rather than assuming assets.
2. Call plan_enforcement for the deterministic routes the engine encodes — garnishee (Form 25/26 with the 14-day service gate before the order-absolute hearing), writ of fieri facias (attachment → 14-day sale notice → 21-day absolute-sale window for immovables) and committal (Form 48 → Form 49 with the strict two-clear-days gate) — and quote the returned steps, forms and gates with their citations.
3. Call compute_post_judgment_interest for interest on the judgment sum; the money comes back in exact kobo and is never estimated.
4. Routes the engine does not encode — judgment debtor summons, charging order, appointment of a receiver, sequestration — may be NAMED only as candidate routes to research and verify with counsel; never present steps, forms or statutory gates for them beyond what this skill text states.
5. Never invent a remedy, form number or deadline: if the engine returned no chain for the route the user wants, say so plainly and route the user to verify that route's requirements.
