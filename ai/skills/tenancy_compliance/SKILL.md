---
skillKey: tenancy_compliance
name: Tenancy & Property Compliance
description: ARIA-side state-aware tenancy law, notice and rent-recovery guidance plus notice drafting.
domain: property
jurisdiction: NG
product: atrium
status: tested
version: 1
changelog: 2026-12-20 initial registry entry (skill-driven architecture Phase 2).
triggers: tenancy, notice to quit, rent demand, service charge, eviction, recovery of premises, tenant, landlord
taskTypes: matter_advice, document_production, general_question
requiredContext: 
references: knowledge-reference
templates: templates-atrium
tools: start_drafting, query_firm_data
requires: 
conflictsWith: 
outputShape: State-scoped tenancy guidance and/or a drafted notice grounded in the tenancy record.
qualityProfile: 
limitations: Tenancy statutes are state-specific; the property's state must be established before any statutory period is asserted. | Rent/service-charge figures come from the property record, never from memory.
humanReviewRequired: true
---

# Tenancy & Property Compliance

## Procedure

1. Identify the property's state first — tenancy law is state-specific; the 36-state list in the property protocol governs which statute and notice period apply.
2. For notices (quit, rent demand, recovery of premises), call start_drafting with the property address, tenancy start/renewal dates, rent amount and the state's statutory notice period.
3. For compliance questions, name the applicable statute and the notice period it prescribes; if the property's state is not confirmed in context, ask for it rather than guessing.
4. Service-charge questions use the property's approved service-charge plan and tenancy-lifecycle dates; never assert a figure the record does not carry.
5. Remind the user that rent-recovery proceedings require the exact statutory notice and period; offer to create the reminder task before the notice expires.
