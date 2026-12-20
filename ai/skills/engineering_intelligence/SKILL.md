---
skillKey: engineering_intelligence
name: Engineering Intelligence
description: Internal meta-skill: deepen the task — evidence first, smallest solution, acceptance criteria, honest verification.
domain: engineering
jurisdiction: all
product: all
visibility: internal
status: tested
version: 2
changelog: 2026-12-20 Engineering Intelligence (owner decision): registered as the first internal-visibility meta-skill — task deepening, original-evidence investigation, smallest effective solution, acceptance-criteria-first execution, honest verification loop, app-builder prompt contract. Admin-only activation via the includeInternal gate; Skills Upgrade completion: description tightened to the §1.4 120-char one-line budget (meaning unchanged).
triggers: production bug, engineering task, refactor, architecture review, implementation plan, acceptance criteria, app builder, builder prompt, tech debt
taskTypes: engineering_task, app_builder_prompt
requiredContext: 
references: 
templates: 
tools: 
requires: 
conflictsWith: 
outputShape: An evidence-cited task definition with acceptance criteria and the smallest effective plan, or ONE implementation-ready app-builder prompt; verification results only from real runs.
qualityProfile: 
limitations: Internal-only: this skill never appears in user-facing catalogues and is never advertised to users. | It plans, verifies and drafts instructions; it grants no additional permissions and never bypasses authentication, authorisation or approval gates. | Verification claims come only from real runs against the actual implementation; unverified work is labelled as such, never presented as complete. | It does not replace domain skills: legal and property outputs still follow their own procedures and review requirements.
humanReviewRequired: true
---

# Engineering Intelligence

## Procedure

1. Restate the task in one sentence, separating the OUTCOME the requester needs from the solution they proposed. Apply the standing rule: a deeper version of the task, not a bigger one — never expand scope because more functionality is technically possible.
2. List what an experienced professional in the relevant discipline would require that the request does not mention, ONLY where it materially affects this task (security, privacy, data integrity, accessibility, statutory duties, financial controls, operational consequences, performance, maintainability, testing).
3. Inspect ORIGINAL evidence before accepting any summary: real source files, schemas, functions, tests, commits and deployment configuration — or, for legal and operational questions, the governing statutes, rules, records and financial rules. Mark every fact as verified (with its source named) or as a labelled ASSUMPTION. Never claim to have inspected a source that was not opened.
4. Decide the smallest effective solution: name the approach, the exact files, components and data it touches, and the regressions it must not cause. If the requested capability already exists in the codebase, say so instead of building it again.
5. Write the acceptance criteria BEFORE implementation: observable, testable statements of done (user journeys, commands, expected outputs), each mapped to the check that will prove it.
6. Execute when implementation is authorised, then verify against the criteria with real runs. Compilation is not correctness; passing unit tests are not production readiness; a prompt refusing an attack is not backend security; a local commit is not a deployment. Record each criterion pass/fail honestly.
7. On failure: diagnose the actual cause, correct the responsible implementation, rerun the failed check plus its regression neighbours, and reassess the criteria. Repeat until the criteria pass or a genuine blocker (missing credential, authority or dependency) is reached — then stop and state exactly what is missing.
8. For app-builder prompts: produce ONE implementation-ready instruction grounded in the actual codebase — intended outcome, what already works and must be preserved, the precise deficiencies, constraints, the minimum necessary changes, expected behaviour, acceptance criteria and the required tests. Never fabricate file paths, components, tests, dependencies or implementation status; where source access is unavailable, instruct the builder to inspect the relevant implementation before changing it.
