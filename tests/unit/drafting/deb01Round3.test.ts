import { describe, expect, it } from "vitest";
import {
    hasOpinionIntent,
    hasReviewIntent,
    resolveDocumentTypeByAlias,
} from "../../../src/legal/drafting/documentTypes";
import { buildProseFillPrompt, validateProseFill } from "../../../src/legal/drafting/assemble";
import type { DictatedContent, ProseSlotSpec } from "../../../src/legal/drafting/types";
import { REVIEW_MEMO_SKELETON, planDocument } from "../../../src/agent-system/draftingPipeline";

// ─── DEB-01 Round 3 (2026-12-26): CF-12 / CF-13 / CF-14 closure ──────────────
// Pins for the three open criticals of the production drafting benchmark:
//   CF-13 wrong-family orchestration — the bare "address" alias hijacked any
//     instruction containing the word (TEST-05 SLA and TEST-08 opinion both
//     resolved to the court written_address AST template), and "Review … a
//     draft tenancy agreement" contain-matched "tenancy agreement" and
//     drafted a FULL agreement (TEST-06).
//   CF-12 conflicting amounts — the blueprint prose-fill prompt never
//     repeated the DRAFT_QUALITY_BAR 14a both-values rule.
//   CF-14 fabricated service assertion — TEST-07's enforcement affidavit
//     asserted "the judgment has been duly served" though service was never
//     dictated; the prose-fill validator now rejects un-instructed service.
//
// The three instructions below are the REAL production benchmark texts
// (recorded in round2-pipeline/TEST-05/06/08-written.json).

const TEST_05_SLA =
    "Draft a Solar Operations and Maintenance Service Level Agreement between Sunrise Energy Solutions Limited (service provider, our client) and Landmark Retail Group Limited (customer) for sites at Ikeja, Lekki, Abeokuta and Sagamu. Annual fee NGN 18,000,000 payable quarterly in advance (NGN 4,500,000 per quarter). Term: two years from 1 February 2026. Response times: 48 hours for critical faults, 5 working days for other faults. Monthly written reporting. Termination on 30 days' notice by either party; 14 days to cure breach. Liability cap: fees paid in the preceding 12 months. Governing law: Federal Republic of Nigeria. Dispute resolution: good-faith negotiation for 30 days, then mediation at the Lagos Multi-Door Courthouse, then arbitration under the Arbitration and Mediation Act 2023, seat Lagos. Party addresses and notice contacts are not provided — use [ADDRESS] placeholders. Do not add a fee escalation clause. Execution blocks with witness lines for both parties.";

const TEST_06_REVIEW =
    "Review, from the landlord's perspective, a draft tenancy agreement between Highbridge Properties Limited (landlord, our client) and Bloom Pharmacy Limited (tenant) for 42 Adetokunbo Ademola Street, Wuse 2, Abuja (FCT). Terms: 3 years from 1 April 2026; rent NGN 25,000,000 per annum; 2 years' rent (NGN 50,000,000) up front, balance in the third year. Flag every clause that conflicts with the Recovery of Premises Act and the FCT's applied tenancy rules — do not use Lagos tenancy law. Draft is not provided — list the clauses to expect and the risks to check.";

const TEST_08_OPINION =
    "Write a legal opinion to the board of Ibadan Community Savings Cooperative Limited (the client) on its proposal to pilot short-term consumer loans of NGN 50,000 to NGN 500,000 to members and non-members in Lagos State. Address: (1) whether a moneylender's licence is required in Lagos State; (2) whether the cooperative model exempts the client from licensing; (3) whether the Banks and Other Financial Institutions Act 2020 applies. Refer to the Lagos State moneylending legislation and BOFIA 2020, marking that the current text, amendments and commencement status of each must be verified against the primary source. Cite no case law and state expressly that no judicial authority has been verified for the opinion. Record as qualifications/assumptions the unknown registration regime of the cooperative (federal or Lagos State), whether it will accept deposits from non-members, and the loan terms. Sign: Amina Okafor, Principal Partner, Akinlade & Partners.";

const slot = (over: Partial<ProseSlotSpec> = {}): ProseSlotSpec => ({
    key: "supportingAffidavit.facts",
    label: "Facts",
    contract: "The facts in support, numbered.",
    maxLength: 6000,
    shape: "numbered",
    factsOnly: true,
    ...over,
});

const dictated = (over: Partial<DictatedContent> = {}): DictatedContent => ({
    reliefs: [],
    groundsOrFacts: [],
    amounts: [],
    periods: [],
    dates: [],
    namedPeople: [],
    specialInstructions: [],
    ...over,
});

describe("CF-13 — wrong-family orchestration is dead (alias + intent gates)", () => {
    it("TEST-05 SLA no longer resolves to written_address via the word 'addresses'", () => {
        expect(resolveDocumentTypeByAlias(TEST_05_SLA)).toBeNull();
    });

    it("TEST-08 opinion no longer resolves to written_address via 'Address: (1)…'", () => {
        expect(resolveDocumentTypeByAlias(TEST_08_OPINION)).toBeNull();
    });

    it("TEST-06 review request no longer resolves to tenancy_or_lease_agreement", () => {
        expect(resolveDocumentTypeByAlias(TEST_06_REVIEW)).toBeNull();
    });

    it("a real written-address request still resolves", () => {
        expect(resolveDocumentTypeByAlias("Draft the final written address of the claimant in Suit No. LD/1234/2026")).toBe("final_written_address");
        expect(resolveDocumentTypeByAlias("Please prepare the claimant's written address on the two issues")).toBe("written_address");
    });

    it("ordinary drafting requests are untouched by the gates", () => {
        expect(resolveDocumentTypeByAlias("Draft a tenancy agreement between A and B for the Lekki shop")).toBe("tenancy_or_lease_agreement");
        expect(resolveDocumentTypeByAlias("Draft a motion on notice for an interlocutory injunction in Suit LD/1234/2026")).toBe("motion_on_notice");
        expect(resolveDocumentTypeByAlias("Draft a deed of assignment over the plot at Banana Island")).toBe("deed_of_assignment");
    });

    it("the letter head-intent guard keeps its precedence (CF-08 pin)", () => {
        expect(resolveDocumentTypeByAlias("Draft a letter to the client confirming receipt of his tenancy agreement")).toBe("formal_demand_letter");
    });

    it("hasReviewIntent fires on the production TEST-06 head and not on drafting requests", () => {
        expect(hasReviewIntent(TEST_06_REVIEW)).toBe(true);
        expect(hasReviewIntent("Vet the service agreement before we sign it")).toBe(true);
        expect(hasReviewIntent("Please review the memorandum of understanding and advise us")).toBe(true);
        expect(hasReviewIntent("Draft a service level agreement between the parties")).toBe(false);
        expect(hasReviewIntent(TEST_05_SLA)).toBe(false);
    });

    it("hasOpinionIntent fires on the production TEST-08 head and not on drafting requests", () => {
        expect(hasOpinionIntent(TEST_08_OPINION)).toBe(true);
        expect(hasOpinionIntent("Prepare an advisory memorandum for the management committee on data residency")).toBe(true);
        expect(hasOpinionIntent(TEST_05_SLA)).toBe(false);
        expect(hasOpinionIntent("Draft a motion on notice for an interlocutory injunction")).toBe(false);
    });

    it("a review request plans through the prose path with the review-memo skeleton", () => {
        const plan = planDocument("contract", undefined, "NG", {
            documentType: resolveDocumentTypeByAlias(TEST_06_REVIEW),
            slotKeys: [],
        });
        expect(plan.generationPath).toBe("prose");
        // The override itself is a pure function of the instruction (same
        // predicate the resolver and the Convex caller use).
        const overridden = hasReviewIntent(TEST_06_REVIEW) ? REVIEW_MEMO_SKELETON : plan.skeletonHint;
        expect(overridden).toBe(REVIEW_MEMO_SKELETON);
        expect(overridden).toContain("do NOT draft or reproduce the document under review");
    });
});

describe("CF-12 — conflicting values rule is repeated in the prose-fill prompt", () => {
    const { system } = buildProseFillPrompt({
        documentType: "formal_demand_letter",
        specs: [slot({ factsOnly: false, shape: "paragraphs" })],
        dictated: dictated({
            amounts: [
                { label: "contract sum", amount: 4800000, currency: "NGN" },
                { label: "balance per ledger", amount: 5200000, currency: "NGN" },
            ],
        }),
        matterNotes: [],
    });

    it("states the both-values rule (never silently pick one)", () => {
        expect(system).toMatch(/CONFLICTING VALUES/);
        expect(system).toMatch(/TWO OR MORE different values/);
        expect(system).toMatch(/NEVER silently pick one/i);
    });

    it("requires a bracketed choice with BOTH figures and a client-confirm note", () => {
        expect(system).toMatch(/bracketed choice with BOTH figures/i);
        expect(system).toMatch(/client to confirm/i);
    });
});

describe("CF-14 — unasserted service facts are banned and backstopped", () => {
    const { system } = buildProseFillPrompt({
        documentType: "supporting_affidavit",
        specs: [slot()],
        dictated: dictated(),
        matterNotes: [],
    });

    it("the prompt carries the no-unasserted-proceeding-facts rule", () => {
        expect(system).toMatch(/NO UNASSERTED PROCEEDING FACTS/);
        expect(system).toMatch(/duly served/i);
        expect(system).toMatch(/unless the dictated content or the matter notes EXPRESSLY state it/i);
    });

    it("rejects a service assertion the dictation never made (the TEST-07 sentence)", () => {
        const v = validateProseFill(
            slot(),
            "1. The judgment has been duly served on the Judgment Debtor and nothing has been satisfied.\n2. Interest remains unpaid.",
            [],
            "Obtain judgment for NGN 85,000,000 with 10% interest; seek leave to issue a writ of fifa against the movable goods of the debtor."
        );
        expect(v.ok).toBe(false);
        expect(v.reason).toMatch(/unasserted service fact/i);
        expect(v.text).toBe("");
    });

    it("keeps the fill when the dictation itself mentions service", () => {
        const v = validateProseFill(
            slot(),
            "1. The writ was served on the Judgment Debtor on 3 June 2026 as pleaded.",
            [],
            "The writ of summons was served on the defendant on 3 June 2026; judgment was entered."
        );
        expect(v.ok).toBe(true);
        expect(v.text).toContain("served on the Judgment Debtor");
    });

    it("stays dormant for legacy callers that do not supply the dictated text", () => {
        const v = validateProseFill(
            slot(),
            "1. The judgment has been duly served on the Judgment Debtor.",
            []
        );
        expect(v.ok).toBe(true);
    });
});
