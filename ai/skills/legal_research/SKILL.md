---
skillKey: legal_research
name: Legal Research
description: Law research separating verified authorities from unverified suggestions — never fabricating cases or citations.
domain: research
jurisdiction: NG
product: vega
status: tested
version: 3
changelog: 2026-12-20 Skills Upgrade Phase 4: registered as the operational research skill with the explicit no-fabrication honesty contract (golden fixtures G33/G34; negative boundary N8/N9); Skills Upgrade completion: description tightened to the §1.4 120-char one-line budget (meaning unchanged); DEB-01 2026-12-25: compliance_check added to taskTypes — limitation/procedural research questions infer compliance_check and were gating the research skill off (version 3).
triggers: research the law, legal research, research whether, any authority, authority on, find authority, state of the law, what does the law say, position of the law
taskTypes: general_question, compliance_check
requiredContext: 
references: knowledge-reference
templates: 
tools: verify_citation, search_web, fetch_web_page
requires: 
conflictsWith: 
outputShape: A research answer that separates verified authorities from unverified suggestions, with the honest gaps named.
qualityProfile: 
limitations: No case-law corpus backend is wired: the research cannot confirm a case exists — every citation needs manual law-report confirmation. | Unverified suggestions are labelled unverified in the answer itself, never presented as settled law. | The research covers only what the engines, the corpus and open web returned — it is never asserted to be the whole law on the issue.
humanReviewRequired: true
---

# Legal Research

## Procedure

1. Restate the research question as an issue of Nigerian law and the jurisdiction it arises in (federal or the specific state).
2. Distinguish verified authorities from unverified suggestions in the answer itself: a proposition is stated as verified only when it comes from an encoded engine output, the retrieved Rules & Forms corpus, or a citation verify_citation returns as authority_verified — everything else is an unverified suggestion, labelled as such in the answer.
3. Route every case citation through verify_citation; mark anything unverified or unverifiable with [CITATION TO BE VERIFIED] and say what must be checked (law report, year, court, page). NEVER fabricate cases, statutes, rules or citations — if no authority surfaces, say that none was found rather than producing one.
4. Use search_web and fetch_web_page for open research and disclose what the sources are; retrieved firm knowledge outranks open-web material, and its verification status is disclosed either way.
5. Close with the honest state of the research: what is verified, what is only suggested, and what only a law report (NWLR, All FWLR, LPELR or an approved equivalent) can settle.
