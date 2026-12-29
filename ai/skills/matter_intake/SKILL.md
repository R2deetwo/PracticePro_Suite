---
skillKey: matter_intake
name: Matter Intake
description: Turns a pasted client narrative into a confirmable intake sheet — grounded, editable, never auto-created.
domain: practice_mgmt
jurisdiction: NG
product: vega
status: tested
version: 1
changelog: 2026-12-29 Matter Intake (PHASE 2): registered as the guided-intake skill over legal/intake/intakeSheet.ts + the submit_intake_sheet tool. Promoted experimental → tested the same day: its six eval anchors pass and the three intake fixtures (correct, tampered, masked) are pinned by tests/unit/intakeSheet.test.ts. experimental never loads in chat, so leaving it there would have made the skill unreachable.
triggers: intake sheet, new client, new matter from, client narrative, brief the firm, intake this
taskTypes: matter_intake
requiredContext: 
references: procedures-workflows
templates: templates-vega
tools: submit_intake_sheet
requires: 
conflictsWith: 
outputShape: A grounded intake sheet with parties, facts, documents, amounts and one list of gaps — rendered as a card the lawyer confirms before anything is created.
qualityProfile: 
limitations: The sheet is a PROPOSAL: nothing is created until the lawyer confirms it on the card. | Money is integer kobo and every amount must appear in the narrative — an amount that does not is dropped, never estimated. | A value the PII shield redacted becomes a gap for the lawyer, never an invention. | The grounding step is deterministic; the model never decides which values are trustworthy.
humanReviewRequired: true
---

# Matter Intake

## Procedure

1. Extract ONLY what the narrative states. Never infer, complete or invent a value, a party, an amount, a date or a document — a missing item goes into `gaps`, not into the sheet.
2. Call submit_intake_sheet ONCE with the whole sheet. Money is integer kobo (18 million naira = 1800000000); dates are written exactly as the narrative gives them, never computed.
3. Put every missing item into `gaps` as one plain question, and ask NOTHING in prose that is already in `gaps` — the card asks the gaps once.
4. Never repeat a question that is already in `gaps` or already answered on the sheet.
5. Give NO legal conclusion, merits assessment or advice before the sheet is confirmed — this step is fact collection, not advice.
6. The tool returns the GROUNDED sheet. Anything it reports as ungrounded was dropped because it could not be tied to the narrative: say so plainly and let the lawyer re-enter it on the card.
7. Only after the lawyer confirms the sheet, analyse the bound matter and call plan_document_packet for the documents to prepare.
8. Not for: a document the user pasted for review (that is document analysis), a tenancy matter (ARIA owns those), or a thread already bound to a matter.
