---
skillKey: pleading_drafting
name: Pleading Drafting
description: Court-process drafting that keeps captions, parties and reliefs on the AST structure with honest placeholders.
domain: drafting
jurisdiction: NG
product: vega
status: tested
version: 4
changelog: 2026-12-20 initial registry entry (skill-driven architecture Phase 2); Phase 1 (matching engine) added the statement-of-defence trigger; Skills Upgrade Phase 4 moved motions/applications to the dedicated motions_and_applications skill (trigger boundary: G9/G15/G26/G27); 2026-12-29 originating-process triggers moved to litigation_process_drafting (owner brief: writ quality).
triggers: pleading, statement of claim, counterclaim, statement of defence, reply
taskTypes: document_production
requiredContext: 
references: knowledge-reference
templates: templates-vega
tools: start_drafting
requires: 
conflictsWith: 
outputShape: A structured court-process draft (HTML in DraftPro) with matter-anchored parties and reliefs.
qualityProfile: court_process
limitations: Court furniture belongs on court processes only (the document-type honesty rule is deterministic in QC). | Facts not in the instruction or matter record stay as [BRACKETED PLACEHOLDERS] — never invented. | The deterministic QC gate currently runs on pipeline outputs; live free-prose drafts rely on the drafting protocol until the next phase wires the gate.
humanReviewRequired: true
---

# Pleading Drafting

## Procedure

1. Confirm the pleading type from the user's instruction (statement of claim, writ of summons, originating process, counterclaim, statement of defence, reply). Motions and other applications are handled by the motions_and_applications skill. If ambiguous, ask one clarifying question before drafting.
2. Call start_drafting with a prompt carrying the pleading type, the parties exactly as they appear in the matter record, the court/division, suit number (when it exists), and the reliefs or application sought.
3. Court captions, suit numbers and filing headings appear ONLY on court processes — never on letters, advisories or agreements.
4. Facts must come from the user's instruction or the matter record; use [BRACKETED PLACEHOLDERS] for anything missing rather than inventing.
5. Remind the user the deterministic court_process QC profile runs on the pipeline path and that the draft needs their review before filing.
