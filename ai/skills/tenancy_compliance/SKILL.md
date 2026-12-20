---
skillKey: tenancy_compliance
name: Tenancy & Property Compliance
description: State-aware tenancy guidance from the encoded notice engine: Lagos periods sourced, other states honestly not encoded.
domain: property
jurisdiction: NG
product: atrium
status: tested
version: 3
changelog: 2026-12-20 initial registry entry (skill-driven architecture Phase 2); Skills Upgrade Phase 5 rewrote the scope around the get_tenancy_notice_period engine (DEF-004 closed: Lagos encoded, all other states/FCT "not encoded — requires verification"; DEF-003 closed: ARIA-only tool via ASSISTANT_ENGINE_ACCESS); Skills Upgrade completion: description tightened to the §1.4 120-char one-line budget (meaning unchanged).
triggers: tenancy, notice to quit, rent demand, service charge, eviction, recovery of premises, tenant, landlord, notice period, quit notice, recovery of possession
taskTypes: matter_advice, document_production, general_question
requiredContext: 
references: knowledge-reference
templates: templates-atrium
tools: start_drafting, get_tenancy_notice_period, query_firm_data
requires: 
conflictsWith: 
outputShape: State-scoped tenancy guidance quoting the notice engine verbatim, and/or a drafted notice grounded in the tenancy record.
qualityProfile: 
limitations: Notice periods come ONLY from get_tenancy_notice_period: Lagos is the encoded jurisdiction (Tenancy Law of Lagos State 2011); every other state and the FCT return "not encoded — requires verification" and are never filled from memory. | Tenancy statutes are state-specific; the property's state must be established before any statutory period is asserted. | Rent/service-charge figures come from the property record, never from memory.
humanReviewRequired: true
---

# Tenancy & Property Compliance

## Procedure

1. Establish the property's state first — tenancy law is state-specific. Take it from the property record in context; if the property's state is not confirmed in context, ask for it rather than guessing.
2. For every notice-period question, call get_tenancy_notice_period with the property's state and the tenancy cycle (the rent payment interval; "at-will" when none is stipulated). Report exactly what the engine returns: the encoded period with its legal source for Lagos; "not encoded — requires verification" for every other state and the FCT.
3. NEVER state, estimate or manufacture a statutory period or provision the tool did not return. For a not-encoded state, the state's Recovery of Premises law must be verified (web research) before any notice is drafted or served — disclose that verification and its result to the user.
4. For notices (quit, rent demand, 7-day notice, recovery of premises), call start_drafting with the property address, tenancy start/renewal dates and rent amount from the record; use [BRACKETED PLACEHOLDERS] for anything the record does not carry.
5. Service-charge questions use the property's approved service-charge plan and tenancy-lifecycle dates; never assert a figure the record does not carry.
6. Offer the concrete follow-up: create the reminder task before the notice expires, or open the tenancy record.
