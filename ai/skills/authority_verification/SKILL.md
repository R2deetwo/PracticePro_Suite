---
skillKey: authority_verification
name: Authority & Citation Verification
description: Verifies cases, statutes and citations through the deterministic verification stack with honest verdicts.
domain: research
jurisdiction: NG
product: vega
status: tested
version: 4
changelog: 2026-12-20 initial registry entry (skill-driven architecture Phase 2); Phase 1 (matching engine) added plural citation/authority triggers; Skills Upgrade Phase 4 added document_production to the task-type set so verification rides on drafting turns that ask for it (G13); Skills Upgrade completion: §1.4 denylist replaced the generic single token verify with the phrases verify citation / verify the cases / cases i cited (spec §1.5).
triggers: citation, cite, precedent, case law, authority, reported case, nwlr, verify citation, verify the cases, cases i cited, citations, authorities
taskTypes: citation_check, matter_advice, general_question, document_production
requiredContext: 
references: knowledge-reference
templates: 
tools: verify_citation
requires: 
conflictsWith: 
outputShape: A per-citation verdict using the four-level vocabulary, plus the exact verification step the user must take.
qualityProfile: 
limitations: authority_verified must never be claimed without a verified corpus entry — today that means never. | No case-law corpus backend is wired; verdicts cap at plausible/unverifiable with explicit disclosure. | Unknown citations surface as [CITATION TO BE VERIFIED] markers, never silent passes.
humanReviewRequired: true
---

# Authority & Citation Verification

## Procedure

1. Extract every authority the user or the draft relies on (cases, statutes, rules of court).
2. Call verify_citation for each. Report results using the four-level verification vocabulary (authority_verified / authority_plausible / authority_unverified / authority_unverifiable).
3. Never claim authority_verified unless the verification harness returned it from a real corpus entry — no case-law corpus backend is wired today, so the ceiling is plausible/unverifiable and you must say so plainly.
4. For unverifiable citations, produce the [CITATION TO BE VERIFIED] marker and explain what the user must check (law report reference, year, court, page).
5. If a citation fails classification, say plainly that it may be fabricated and must be removed or verified before the document is filed.
