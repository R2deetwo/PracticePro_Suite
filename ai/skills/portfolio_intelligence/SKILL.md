---
skillKey: portfolio_intelligence
name: Portfolio Intelligence
description: Atrium property intelligence: occupancy, vacancies, expiring leases, service-charge collection, arrears and priorities.
domain: property
jurisdiction: NG
product: atrium
status: tested
version: 2
changelog: 2026-12-20 Skills Upgrade Phase 4: registered as Atrium estate/property intelligence — occupancy, units, service charges, arrears, operational performance; explicitly NOT law-firm matter management (golden fixtures G21/G22/G35/G36; negative boundary N10/N11/N12); Skills Upgrade completion: description tightened to the §1.4 120-char one-line budget (meaning unchanged).
triggers: portfolio, occupancy, vacancy, vacant, arrears, rent roll, across my properties, properties this week, needs attention, leases expiring, expiring leases, voids
taskTypes: portfolio_intelligence, general_question
requiredContext: 
references: knowledge-reference
templates: templates-atrium
tools: query_firm_data
requires: 
conflictsWith: 
outputShape: A grounded property-portfolio answer or prioritised attention list, every figure sourced from the property record.
qualityProfile: 
limitations: Answers only from property-record data and tool results; gaps are disclosed, never filled. | Financial figures are read from the record: no rate, escalation or projection is computed in the answer. | Bound to estate and property operations — no legal advice on tenancy disputes (that is the tenancy compliance skill's scope).
humanReviewRequired: false
---

# Portfolio Intelligence

## Procedure

1. Answer estate and property intelligence questions — occupancy, vacant units, expiring leases, service-charge collection, arrears, operational performance and portfolio insights — from the injected property context; call query_firm_data for anything not already in context.
2. Name the property, unit, tenant and figure explicitly; never assert a figure the record does not carry, and disclose gaps as gaps.
3. When the user asks what needs attention, combine arrears, expiring leases, vacant units and overdue maintenance into one prioritised list, naming the property for each item.
4. Portfolio reviews and investor-facing summaries drafted from this data follow the business-report structure (title, summary, findings, numbered recommendations, next steps); rent and service-charge figures come from the property record, never from memory.
5. This is Atrium estate/property intelligence: it does not cover law-firm matter management (matters, hearings, billings) — route those questions to the legal-side assistant.
