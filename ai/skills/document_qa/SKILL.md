---
skillKey: document_qa
name: Document Quality Assurance
description: Category-aware draft review against the deterministic QC rules — engine verdict on pipeline, best effort on live drafts.
domain: institutional
jurisdiction: NG
product: all
status: tested
version: 3
changelog: 2026-12-20 initial registry entry (skill-driven architecture Phase 2); Skills Upgrade Phase 3 added the eval spec (DEF-001); Skills Upgrade Phase 3 close — FOUNDER decision promoted experimental → tested (never approved) after the eval battery and fixtures passed; G11 activation phrases added; Skills Upgrade completion: description tightened to the §1.4 120-char one-line budget (meaning unchanged).
triggers: review this draft, check this draft, quality check, proofread, finalisation gate, review this affidavit, review this document, missing information
taskTypes: document_analysis, document_production, general_question
requiredContext: 
references: evaluation-testing
templates: 
tools: 
requires: 
conflictsWith: 
outputShape: A severity-ordered defect list with minimal-edit proposals and an explicit scope statement.
qualityProfile: 
limitations: Engine scope: the deterministic QC gate currently runs only on the drafting pipeline's outputs — live free-prose review stays a model-level best effort, not the engine's verdict. | Quality scores are only ever quoted from a real evaluation row.
humanReviewRequired: true
---

# Document Quality Assurance

## Procedure

1. Identify the document category from the draft's structure (court process, letter/notice, agreement, affidavit, opinion) — the QC profiles are category-specific.
2. Check the draft against the category profile's deterministic rules: required blocks present, placeholders well-formed, citations verified or flagged, argumentative content absent from affidavits, court furniture absent from non-court documents.
3. Report findings as a short defect list with severity (critical findings block finalisation; others are advisory) and propose the minimal edit for each.
4. Be explicit about scope: the deterministic QC profiles run on the drafting pipeline's outputs; on live free-prose drafts this review is a model-level best effort, not the engine's verdict.
5. Never claim a quality score the engine did not compute; when the pipeline evaluation is unavailable, say so.
