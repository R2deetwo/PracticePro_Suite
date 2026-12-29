---
skillKey: litigation_process_drafting
name: Litigation Process Drafting
description: Originating processes (writ, originating summons/motion, petition, indorsement) — structure and discipline only.
domain: litigation
jurisdiction: NG
product: vega
status: tested
version: 1
changelog: 2026-12-29 initial registry entry (owner brief: DraftPro litigation drafting quality): originating-process triggers moved here from pleading_drafting; golden fixtures pin "draft a sample writ of summons" to this skill and away from pleading_drafting.
triggers: writ of summons, writ, originating process, originating summons, originating motion, petition, indorsement of claim, endorsement of claim
taskTypes: document_production
requiredContext: 
references: knowledge-reference
templates: templates-vega
tools: start_drafting
requires: 
conflictsWith: 
outputShape: A structured originating process (HTML in DraftPro): court heading, suit number, parties, process title and command, dated line, issuing solicitor; a writ carries the indorsement of claim on the reverse.
qualityProfile: court_process
limitations: Carries structure and discipline only — never statute text; rule citations stay [RULE TO BE CONFIRMED] until the lawyer confirms them. | Facts not in the instruction or matter record stay as short noun [BRACKETED PLACEHOLDERS] — never invented. | A document named in the purpose clause (statement of claim after a writ) is planned as a companion, not drafted in its place.
humanReviewRequired: true
---

# Litigation Process Drafting

## Procedure

1. Identify the originating process from the HEAD of the instruction: writ of summons, originating summons, originating motion, petition or indorsement of claim. A document merely named in the purpose clause (for example the statement of claim that follows a writ) is a companion for packet planning — never the instrument you draft.
2. Call start_drafting with documentType set to the exact instrument (writ_of_summons, originating_summons, originating_motion, petition or indorsement_of_claim); the title and the documentType must agree.
3. The deterministic template owns the structure: court name as the first line from the jurisdiction profile, suit number, the conventional parties block (name, address, role label beneath), the process title, the command or provisions, the full current date, the issuing solicitor from the firm record and the address for service; a writ carries the indorsement of claim on its reverse after a page break.
4. No notes, no instructions and no filler in the body: one short noun [BRACKETED PLACEHOLDER] per missing fact (at most six words); never write a rule number, appearance period, endorsement wording or fee from memory — leave [RULE TO BE CONFIRMED].
5. Self-check before handing over: the instrument matches the request; the court name is the first line; the parties block is conventional; the date and the firm details are filled; there is no [NOTE, no "E.G.", no empty or duplicate numbering, and only short noun placeholders.
6. Remind the user the deterministic court_process QC profile runs on the pipeline path and that the process needs their review before filing.
