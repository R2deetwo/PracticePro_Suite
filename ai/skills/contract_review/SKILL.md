---
skillKey: contract_review
name: Contract & Agreement Review
description: Clause-by-clause risk review for the client's side of an agreement, with minimal redlines and honest gaps.
domain: drafting
jurisdiction: NG
product: all
status: tested
version: 2
changelog: 2026-12-20 Skills Upgrade Phase 4: registered as the operational contract/lease risk-review skill for both products (golden fixtures G14/G31/G32/G40; negative boundary N6/N7); Skills Upgrade completion: description tightened to the §1.4 120-char one-line budget (meaning unchanged).
triggers: review this contract, review this agreement, review this lease, review this tenancy agreement, clause by clause, risks, risk, enforceability, loophole, ambiguity
taskTypes: document_analysis, general_question
requiredContext: 
references: knowledge-reference
templates: 
tools: analyze_document
requires: 
conflictsWith: 
outputShape: A severity-ordered risk register: clause, risk, impact for the client's side, minimal redline or clarifying question.
qualityProfile: contract
limitations: The review identifies risks; it does not clear the contract for signature and never certifies it risk-free. | Missing formalities (stamp duty, consent, registration) are flagged for verification against current requirements, not asserted. | The deterministic contract QC profile runs on pipeline outputs; live reviews rely on this protocol.
humanReviewRequired: true
---

# Contract & Agreement Review

## Procedure

1. Establish the document's type, which party the client is, and what the review is for (signing decision, negotiation, risk audit).
2. Call analyze_document when a document is attached, then review clause by clause: commercial risk (price, payment, termination, liability caps, indemnities), legal risk (capacity, authority, illegality), drafting risk (ambiguity, conflicting clauses, undefined terms, unbalanced obligations) and enforceability risk (unenforceable terms, missing statutory formalities).
3. For each finding give: the clause, the risk, why it matters for the client's side, and the minimal redline or question that fixes it — severity-ordered.
4. Facts and figures come from the document and the client's instruction only; anything the document does not say is a gap to flag, never an assumption to fill silently.
5. The review is model-level analysis — it is NOT the deterministic contract QC verdict, and it is not advice that the contract is safe to sign; the client decides with counsel.
