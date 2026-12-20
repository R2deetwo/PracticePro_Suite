---
skillKey: written_address
name: Written Address Drafting
description: Closing addresses: issues for determination, argument on the record, verified authorities, honest placeholders.
domain: drafting
jurisdiction: NG
product: vega
status: tested
version: 2
changelog: 2026-12-20 Skills Upgrade Phase 4: registered as an operational litigation-drafting skill (golden fixtures G8/G13/G23/G24/G25; negative boundary N2/N3); Skills Upgrade completion: description tightened to the §1.4 120-char one-line budget (meaning unchanged).
triggers: written address, final written address, closing address, address in support, brief of argument, written submission, final submissions
taskTypes: document_production
requiredContext: 
references: knowledge-reference
templates: templates-vega
tools: start_drafting, verify_citation
requires: 
conflictsWith: 
outputShape: A structured written address: caption, issues for determination, per-issue argument with authorities, relief sought, counsel sign-off.
qualityProfile: written_address
limitations: Propositions of law not backed by a verified or disclosed authority are counsel's submissions, not authority — they are labelled as such. | No case-law corpus backend is wired: every citation needs manual law-report confirmation before filing, and unverified ones carry the [CITATION TO BE VERIFIED] marker. | The deterministic written_address QC profile runs on pipeline outputs; live free-prose drafting relies on this protocol.
humanReviewRequired: true
---

# Written Address Drafting

## Procedure

1. Confirm the side and posture (claimant/defendant/appellant, trial or appellate) and the issues for determination; ask one clarifying question if the instruction is ambiguous.
2. Call start_drafting with the court, the parties exactly as they appear in the matter record, the issues and the client's position on each issue.
3. Structure: court caption, party-titled address, issues for determination, argument/submission per issue anchored on the record, conclusion stating the relief sought, counsel sign-off. Court captions belong on this court process only — never on letters, advisories or agreements.
4. Facts and record references come from the instruction or the matter record; use [BRACKETED PLACEHOLDERS] for anything missing rather than inventing.
5. Route every case, statute or rule cited through verify_citation; anything unverified or unverifiable carries the [CITATION TO BE VERIFIED] marker and is disclosed as such before filing.
6. Remind the user the deterministic written_address QC profile runs on the pipeline path and the address needs their review before filing.
