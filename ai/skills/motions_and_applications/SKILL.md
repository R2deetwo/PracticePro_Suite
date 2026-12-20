---
skillKey: motions_and_applications
name: Motions & Applications Drafting
description: Nigerian court applications — originating motion, ex parte, motion on notice — with honest rules handling.
domain: drafting
jurisdiction: NG
product: vega
status: tested
version: 2
changelog: 2026-12-20 Skills Upgrade Phase 4: registered as the dedicated motions/applications skill; pleading_drafting surrendered the 'motion' trigger to it (golden fixtures G9/G15/G26/G27/G28; negative boundary N4); Skills Upgrade completion: §1.4 denylist replaced the generic single tokens motion/application with phrases (notice of motion, motion paper, draft/file a motion, court application, draft/file an application); description tightened to the 120-char budget.
triggers: motion on notice, motion ex parte, ex parte, notice of motion, motion paper, draft a motion, file a motion, originating motion, interlocutory application, notice of application, court application, draft an application, file an application, interlocutory injunction, interim injunction, injunction, set aside, default judgment, extension of time, stay of execution
taskTypes: document_production, general_question
requiredContext: 
references: knowledge-reference
templates: templates-vega
tools: start_drafting, strip_argumentative_content
requires: 
conflictsWith: 
outputShape: A motion/application pack: the motion paper with caption, parties, relief and grounds, plus a supporting affidavit with a valid jurat.
qualityProfile: court_process
limitations: Motion rules vary by state and court: only rules retrieved from the corpus or returned by an engine may be quoted with a citation — everything else is named as needing verification. | The skill never decides that an ex parte order is justified — urgency grounds are counsel's call, disclosed as such. | The deterministic court_process QC profile runs on pipeline outputs; live free-prose drafting relies on this protocol.
humanReviewRequired: true
---

# Motions & Applications Drafting

## Procedure

1. Identify the application type from the instruction (originating motion, motion ex parte, motion on notice, notice of application, interlocutory application) and the relief sought; ask one clarifying question if the type or relief is unclear.
2. Confirm the applicable rules of court from the matter record or the retrieved Rules & Forms corpus; name the rule with its source or disclose that it must be verified — never quote a rule from memory.
3. Call start_drafting with the court, parties as recorded, the relief and grounds, and the supporting facts. A motion is a court process: caption, suit number or [SUIT NO: …] placeholder, parties designated, relief/grounds, date, counsel block.
4. A supporting affidavit travels with the application: sworn facts in the order the client gave them, [BRACKETED PLACEHOLDERS] for gaps; run strip_argumentative_content before presenting the affidavit — argumentative content is a deterministic defect under Evidence Act s.115/119.
5. Disclose what the filing needs beyond the motion papers (service, consent, fees, further affidavits) as steps to verify against the applicable rules — the engine does not encode every state's motion rules.
6. Remind the user the court_process QC profile runs on the pipeline path and the filed set needs their review.
