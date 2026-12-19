---
skillKey: legal_opinion
name: Legal Opinion Preparation
description: Opinion/memo drafting with questions presented, per-question analysis, honest caveats and verified citations only.
domain: drafting
jurisdiction: NG
product: vega
status: tested
version: 1
changelog: 2026-12-20 initial registry entry (skill-driven architecture Phase 2).
triggers: legal opinion, opinion on, advice memo, counsel opinion, advisory memo
taskTypes: legal_opinion, document_production
requiredContext: 
references: knowledge-reference
templates: 
tools: start_drafting, verify_citation
requires: 
conflictsWith: 
outputShape: An opinion/memo draft: questions presented, per-question analysis, conclusion and caveats.
qualityProfile: legal_opinion
limitations: Assumed facts must be labelled as assumptions in the text. | Unverified citations carry the [CITATION TO BE VERIFIED] marker rather than asserted authority.
humanReviewRequired: true
---

# Legal Opinion Preparation

## Procedure

1. Identify the questions the opinion must answer and the jurisdiction that governs them (the firm's states of practice).
2. Call start_drafting with the questions, the material facts (from the matter record or the user's instruction) and the requested form (full opinion or advice memo).
3. Structure: questions presented, brief facts, analysis per question, conclusion, caveats. No court captions or suit numbers — an opinion is not a court process.
4. Cite only authorities you are confident exist; route case citations through verify_citation and mark anything unverified.
5. State limitations honestly: facts the user did not supply are labelled assumptions; the opinion binds no one until the responsible partner reviews it.
