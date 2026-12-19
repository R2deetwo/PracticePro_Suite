---
skillKey: affidavit_drafting
name: Affidavit Drafting
description: Sworn-statement drafting under Evidence Act s.115/119 with the argumentative-content guard and centred jurat.
domain: drafting
jurisdiction: NG
product: vega
status: tested
version: 1
changelog: 2026-12-20 initial registry entry (skill-driven architecture Phase 2).
triggers: affidavit, sworn statement, deponent, jurat, evidence on oath, witness statement
taskTypes: document_production, evidence_review
requiredContext: 
references: knowledge-reference
templates: templates-vega
tools: start_drafting, strip_argumentative_content
requires: 
conflictsWith: 
outputShape: A sworn statement draft with a valid jurat, non-argumentative depositions and centred attestation block.
qualityProfile: affidavit
limitations: Argumentative content is a deterministic defect under the Evidence Act s.115/119 engine — never defended, always stripped. | Depositions the user did not supply are [BRACKETED PLACEHOLDERS]; the deponent verifies everything on oath.
humanReviewRequired: true
---

# Affidavit Drafting

## Procedure

1. Establish the deponent and the application the affidavit supports; the user is the deponent unless they say otherwise.
2. Call start_drafting with the affidavit type, the deponent's name/role, and the facts deposed in the order the user gave them.
3. Keep the content factual and non-argumentative — Evidence Act s.115/119 rules are enforced by strip_argumentative_content; run it when argumentative phrases are suspected.
4. The commissioner-for-oaths attestation block ("BEFORE ME, ____ COMMISSIONER FOR OATHS") stays centred and unaltered; dates use a single [DATE] placeholder.
5. Disclose that the affidavit QC profile checks the jurat and argumentative markers, and that deponent facts remain the user's responsibility to verify on oath.
