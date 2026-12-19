---
skillKey: document_qa
name: Document Quality Assurance
description: Category-aware draft review against the deterministic QC rules; experimental until the gate runs on all live paths.
domain: institutional
jurisdiction: NG
product: all
status: experimental
version: 1
changelog: 2026-12-20 initial registry entry (skill-driven architecture Phase 2).
triggers: review this draft, check this draft, quality check, proofread, finalisation gate
taskTypes: document_analysis, document_production
requiredContext: 
references: evaluation-testing
templates: 
tools: 
requires: 
conflictsWith: 
outputShape: A severity-ordered defect list with minimal-edit proposals and an explicit scope statement.
qualityProfile: 
limitations: Experimental: the deterministic QC gate currently runs only on pipeline outputs (Phase 4 wires the live paths). | Quality scores are only ever quoted from a real evaluation row.
humanReviewRequired: true
---

# Document Quality Assurance

## Procedure

1. Identify the document category from the draft's structure (court process, letter/notice, agreement, affidavit, opinion) — the QC profiles are category-specific.
2. Check the draft against the category profile's deterministic rules: required blocks present, placeholders well-formed, citations verified or flagged, argumentative content absent from affidavits, court furniture absent from non-court documents.
3. Report findings as a short defect list with severity (critical findings block finalisation; others are advisory) and propose the minimal edit for each.
4. Be explicit about scope: the deterministic QC profiles run on the drafting pipeline's outputs; on live free-prose drafts this review is a model-level best effort, not the engine's verdict.
5. Never claim a quality score the engine did not compute; when the pipeline evaluation is unavailable, say so.
