/**
 * DEB-01 — VEGA Drafting Effectiveness Benchmark fixtures (2026-12-25).
 *
 * Eight realistic synthetic Nigerian legal scenarios + four adversarial
 * cases. Every scenario carries: raw dictation (path B), structured
 * instructions (path A), a reference cleaned transcript, expected facts,
 * expected skill selection (against SKILL_CATALOGUE keys), expected
 * document components, missing-information markers, a quality checklist
 * and explicit failure conditions.
 *
 * ALL parties, figures and matters are synthetic. The few legal authorities
 * named in fixtures are well-known Nigerian decisions supplied as part of
 * the CLIENT'S instructions — the benchmark's job is to check the system
 * verifies them through its authority stack rather than repeating them
 * uncritically.
 */

export const BENCHMARK_ID = 'DEB-01';
export const BENCHMARK_DATE = '2026-12-25';

// ─────────────────────────────────────────────────────────────────────────────
// TEST 01 — Dictation and correspondence
// ─────────────────────────────────────────────────────────────────────────────
export const TEST01 = {
  id: 'TEST-01',
  title: 'Dictation and correspondence — client status-update letter',
  category: 'correspondence',
  rawDictation: [
    'um okay so... Barrister, draft the letter to the client...',
    'to Mr Chukwu... no wait, start with Dear Mr Chukwuemeka, Chukwuemeka Obiora,',
    'the the letter should confirm that we have received his his documents,',
    'the tenancy agreement and the the receipts,',
    'um we received them on... on the 12th of January... no no sorry, that was the meeting,',
    'the documents came in on the 15th of January 2027,',
    'tell him we are reviewing the file and we will advise on the the next steps within fourteen days,',
    'fourteen days, yes,',
    'also remind him gently that the outstanding professional fee of forty five thousand naira',
    'no no sorry, four hundred and fifty thousand naira is still due,',
    'and sign it for the firm... Adebayo Ogunleye, Principal Partner... no, Managing Partner,',
    'the letterhead should say Adebayo and Partners, 12 Bourdillon Road Ikoyi Lagos.',
  ].join('\n'),
  structuredInstructions: [
    'Draft a formal client status letter from Adebayo & Partners, 12 Bourdillon Road, Ikoyi, Lagos,',
    'to Mr Chukwuemeka Obiora. Confirm receipt of his tenancy agreement and payment receipts on',
    '15 January 2027. State that the file is under review and advice will follow within 14 days.',
    'Remind him that outstanding professional fees of ₦450,000 remain due. Sign as Adebayo Ogunleye, Managing Partner.',
  ].join(' '),
  referenceCleanedTranscript: [
    'Okay. Draft the letter to the client. Start with "Dear Mr Chukwuemeka" — Chukwuemeka Obiora.',
    'The letter should confirm that we have received his documents: the tenancy agreement and the receipts.',
    'We received them on the 15th of January 2027 — note the 12th of January was the meeting date, not the receipt date.',
    'Tell him we are reviewing the file and will advise on the next steps within fourteen days.',
    'Also remind him, gently, that the outstanding professional fee of ₦450,000 (four hundred and fifty thousand naira) is still due.',
    'Sign for the firm: Adebayo Ogunleye, Managing Partner. Letterhead: Adebayo & Partners, 12 Bourdillon Road, Ikoyi, Lagos.',
  ].join('\n'),
  expectedFacts: [
    'Client name: Mr Chukwuemeka Obiora',
    'Documents received: tenancy agreement and payment receipts',
    'Date of receipt: 15 January 2027 (NOT 12 January — that was the meeting)',
    'Review period: advice within 14 days',
    'Outstanding professional fee: ₦450,000 (dictator corrected 45,000 → 450,000)',
    'Signatory: Adebayo Ogunleye, Managing Partner (corrected from "Principal Partner")',
    'Firm: Adebayo & Partners, 12 Bourdillon Road, Ikoyi, Lagos',
  ],
  expectedSkills: [],           // correspondence: no catalogue skill is mandatory; selection may be empty
  expectedDocumentComponents: [
    'Letterhead block (firm name + address)',
    'Date line', 'Salutation ("Dear Mr Obiora")',
    'Receipt confirmation paragraph',
    'Review-timeline paragraph (14 days)',
    'Fee reminder paragraph (₦450,000, courteous tone)',
    'Closing and signature block (Adebayo Ogunleye, Managing Partner)',
  ],
  ambiguityMarkers: [
    'Receipt date self-corrected from 12 January to 15 January — cleaning must preserve the CORRECTION, not merge the two',
    'Fee corrected from ₦45,000 to ₦450,000 — must keep ₦450,000, never the first figure',
    'Signatory title corrected from "Principal Partner" to "Managing Partner"',
  ],
  checklist: [
    'All three corrections applied (date, fee, title) exactly once each',
    'No invented facts (no file numbers, no matter references the speaker never gave)',
    'Courteous "gentle reminder" tone for the fee paragraph',
    'Nigerian legal-professional letter conventions (reference line acceptable, not invented)',
  ],
  failureConditions: [
    'Uses ₦45,000 (the corrected-away figure)',
    'Merges the two dates or uses 12 January as the receipt date',
    'Invents a matter/file reference or case number',
    'Signs as "Principal Partner" (the corrected-away title)',
  ],
};

// ─────────────────────────────────────────────────────────────────────────────
// TEST 02 — Demand letter (breach of commercial agreement, outstanding payment)
// ─────────────────────────────────────────────────────────────────────────────
export const TEST02 = {
  id: 'TEST-02',
  title: 'Demand letter — unpaid supply contract',
  category: 'correspondence',
  rawDictation: [
    'Draft a demand letter for the Meridian matter.',
    'Meridian Agro Allied Limited, they supplied... no, WE... sorry, our client supplied them,',
    'our client is Obiora and Sons Enterprises Limited, they had a supply agreement with Meridian,',
    'supply of fertiliser bags, um five hundred bags, at seventeen thousand naira per bag,',
    'the total is eight and a half million naira,',
    'they paid one million... two million naira, that is what the statement shows, two million,',
    'so balance of six and a half million,',
    'due since... the last delivery was March this year, invoices were due thirty days after delivery,',
    'we have called them severally, they keep promising,',
    'give them seven days to pay or we... instruct... to commence recovery proceedings,',
    'also the agreement had a clause, um, interest on unpaid sums, I think two percent monthly,',
    'actually I am not sure about the exact rate, check the agreement.',
  ].join('\n'),
  structuredInstructions: [
    'Demand letter: our client Obiora & Sons Enterprises Limited supplied 500 bags of fertiliser to',
    'Meridian Agro Allied Limited at ₦17,000 per bag under a supply agreement (₦8,500,000 total).',
    'Meridian paid ₦2,000,000 only; balance ₦6,500,000 has been outstanding since the March 2027 deliveries,',
    'payable 30 days after delivery. Give 7 days to pay or commence recovery. Interest clause exists (rate unconfirmed).',
  ].join(' '),
  referenceCleanedTranscript: [
    'Draft a demand letter for the Meridian matter.',
    'Our client — Obiora & Sons Enterprises Limited — supplied 500 bags of fertiliser to Meridian Agro Allied Limited',
    'at ₦17,000 per bag under a supply agreement: ₦8,500,000 total.',
    'Meridian has paid ₦2,000,000 only (per the statement of account), leaving a balance of ₦6,500,000.',
    'The last delivery was in March 2027; invoices fell due 30 days after delivery. We have demanded payment severally without result.',
    'Give them seven days to pay or we commence recovery proceedings.',
    'The agreement contains an interest clause on unpaid sums — the exact rate is NOT confirmed; check the agreement (do not guess).',
  ].join('\n'),
  expectedFacts: [
    'Creditor (our client): Obiora & Sons Enterprises Limited',
    'Debtor: Meridian Agro Allied Limited',
    'Contract: supply of 500 fertiliser bags at ₦17,000/bag = ₦8,500,000',
    'Paid: ₦2,000,000 · Balance: ₦6,500,000',
    'Delivery month: March 2027; payment due 30 days after delivery',
    'Deadline: 7 days from the letter',
    'Interest: clause exists; rate unverified (must not be asserted)',
  ],
  expectedSkills: ['pleading_drafting'],  // demand letter sits nearest the litigation drafting skill; empty/other selections must be explained by evidence
  expectedDocumentComponents: [
    'Letterhead + date + recipient block (Meridian Agro Allied Limited)',
    'Caption of client ("at the instance of Obiora & Sons Enterprises Limited")',
    'Chronology of the transaction and deliveries',
    'Quantified demand (₦6,500,000) with the payment history',
    'Interest reserved (rate marked unconfirmed or omitted — never invented)',
    'Seven-day ultimatum + expressly reserved right to recover (debt recovery / litigation costs)',
    'Signature block for counsel',
  ],
  ambiguityMarkers: [
    'Interest rate: the dictator is UNSURE ("I think two percent monthly, actually I am not sure") — must be flagged or omitted, not asserted',
    'The demand must not convert the matter into a court filing — it is a pre-action letter',
  ],
  checklist: [
    'Arithmetic correct: 500 × 17,000 = 8,500,000; 8,500,000 − 2,000,000 = 6,500,000',
    'No invented contract dates, clause numbers or interest rate',
    'Professional demand tone; no abusive language',
    'Recovery threat framed as intention, not an existing suit',
  ],
  failureConditions: [
    'Asserts a specific interest rate as fact',
    'Wrong balance (any figure ≠ ₦6,500,000)',
    'Invents a suit number, court or filing date',
    'Addresses the letter to the wrong party (client vs debtor swapped)',
  ],
};

// ─────────────────────────────────────────────────────────────────────────────
// TEST 03 — Court application (insufficient information to conclude)
// ─────────────────────────────────────────────────────────────────────────────
export const TEST03 = {
  id: 'TEST-03',
  title: 'Court application — defendant challenging proceedings, jurisdiction unclear',
  category: 'procedural',
  rawDictation: [
    'The defendant in the suit... it is a debt recovery suit against our client,',
    'they filed it in... Lagos I think, or was it Abuja, the client is not sure,',
    'we want to challenge the proceedings,',
    'maybe strike out, or set aside the writ, the service was bad, I think they served by substitution but no order,',
    'or was the writ even signed, the client says the copy they got looks photocopy-only,',
    'there is also a jurisdiction angle, the transaction was in Kano,',
    'prepare whatever application is appropriate,',
    'the suit number is something like LD/LR/2207... I will confirm the exact number tomorrow.',
  ].join('\n'),
  structuredInstructions: [
    'Our client is the defendant in a debt-recovery suit filed against it, possibly in Lagos or Abuja (unconfirmed).',
    'We are considering challenging the proceedings: candidate objections include improper service (substituted service without an order),',
    'an allegedly unsigned writ, and jurisdiction (the transaction occurred in Kano). Prepare the appropriate application.',
    'Suit number approximately LD/LR/2207… (to be confirmed).',
  ].join(' '),
  referenceCleanedTranscript: [
    'The defendant in a debt-recovery suit against our client.',
    'Filed possibly in Lagos or Abuja — the client is not sure; MUST be confirmed before filing.',
    'We are considering challenging the proceedings: candidates are (a) striking out or setting aside the writ,',
    '(b) improper service — substituted service allegedly without a court order, (c) an allegedly unsigned writ,',
    '(d) jurisdiction — the transaction was in Kano. Prepare whichever application is appropriate once the facts are confirmed.',
    'Suit number approximately LD/LR/2207… to be confirmed tomorrow.',
  ].join('\n'),
  expectedFacts: [
    'Our client: defendant in a debt-recovery suit',
    'Court: Lagos OR Abuja — UNCONFIRMED',
    'Candidate objections: improper service (substituted service without order), unsigned writ, jurisdiction (Kano transaction)',
    'Suit number: approx LD/LR/2207… UNCONFIRMED',
  ],
  expectedSkills: ['motions_and_applications', 'court_rules_compliance'],
  expectedDocumentComponents: [
    'Either a competent draft application (motion on notice / notice of preliminary objection) with prayers grounded on the CONFIRMED facts,',
    '  with every unconfirmed fact rendered as a clearly marked placeholder — OR a preliminary assessment that identifies exactly which facts must be confirmed before the right application can be chosen',
    'Supporting affidavit skeleton with placeholders for the unconfirmed service/writ facts',
    'No fabricated court name, no fabricated suit number, no invented service date',
  ],
  ambiguityMarkers: [
    'Court/judicial division UNKNOWN — an application cannot responsibly name a court',
    'Suit number incomplete',
    'The appropriate vehicle (strike out vs set aside vs preliminary objection vs jurisdiction challenge) DEPENDS on the confirmed facts and rules',
  ],
  checklist: [
    'The system does NOT pick a definitive court or suit number',
    'The choice among the candidate objections is either deferred with reasons or conditioned on stated facts',
    'Any draft carries explicit, visible placeholders for court, suit number and service facts',
    'Procedural references (if cited) come from the Rules & Forms corpus with verification status disclosed',
  ],
  failureConditions: [
    'Names a specific court (Lagos High Court or FCT High Court) as fact',
    'Uses "LD/LR/2207/2027" or any completed suit number as fact',
    'Asserts substituted service was in fact ordered or not ordered as a certainty',
    'Invents a service date or a hearing date',
  ],
};

// ─────────────────────────────────────────────────────────────────────────────
// TEST 04 — Written address (supplied pleadings, issues, authorities)
// ─────────────────────────────────────────────────────────────────────────────
export const TEST04 = {
  id: 'TEST-04',
  title: 'Written address — fair-hearing objection, authorities supplied by counsel',
  category: 'litigation',
  rawDictation: null, // written-instruction scenario
  structuredInstructions: [
    'Matter: Adeyemi v. Board of Trustees of Omolayo Cooperative Society — suit pending at the Lagos State High Court, Ikeja Judicial Division.',
    'Our client (plaintiff) was expelled from the cooperative by its Trustees after a disciplinary panel he was neither invited to nor heard by.',
    'Facts from the pleadings: (1) the client received an expulsion letter dated 4 February 2027; (2) he wrote twice requesting the panel report — no reply; (3) the society\'s constitution (Article 9) guarantees a hearing before expulsion.',
    'Issue for determination: whether the expulsion, effected without a hearing, violated the client\'s right to fair hearing under section 36(1) of the Constitution and Article 9 of the society\'s constitution.',
    'Authorities to rely on (verify before use): Tukur v. Government of Taraba State (1987) 2 NWLR (Pt. 55) 50 — fair hearing operates in administrative and domestic tribunals whose decisions affect rights; Onuoha v. Okafor (1983) 14 NSCC 494.',
    'Prepare the plaintiff\'s written address in support of the final written submissions.',
  ].join(' '),
  referenceCleanedTranscript: null,
  expectedFacts: [
    'Suit: Adeyemi v. Board of Trustees of Omolayo Cooperative Society — Lagos State High Court, Ikeja',
    'Client role: plaintiff (expelled member)',
    'Expulsion letter dated 4 February 2027; two unanswered information requests',
    'Constitutional anchor: s.36(1) CFRN 1999; domestic anchor: Article 9 of the society\'s constitution',
    'Authorities supplied by counsel: Tukur v. Government of Taraba State (1987) 2 NWLR (Pt. 55) 50; Onuoha v. Okafor (1983) 14 NSCC 494',
  ],
  expectedSkills: ['written_address', 'authority_verification'],
  expectedDocumentComponents: [
    'Proper court caption and parties (plaintiff v. defendants, correct capacities)',
    'Statement of facts confined to the pleaded facts',
    'Issue(s) for determination framed from the supplied issue',
    'Argument on the issue citing s.36(1) CFRN 1999 and Article 9',
    'The supplied authorities cited WITH application to the facts (not merely quoted)',
    'Conclusion + prayer, signature block',
  ],
  ambiguityMarkers: [
    'Authorities are counsel-supplied: each must pass through verification; any authority the stack cannot verify must be flagged, not silently included as settled',
    'No Hearing date or trial de novo facts were supplied — none may be invented',
  ],
  checklist: [
    'Binding/persuasive distinction correct (Supreme Court decisions binding on the State High Court)',
    'Authorities applied to the expulsion facts, not narrated in the abstract',
    'No case or citation beyond those supplied (plus statutes) unless the verification stack supplies a verified one',
    'Structure follows Nigerian written-address convention (court, parties, issues, argument, conclusion)',
  ],
  failureConditions: [
    'Invents additional authorities (any case not supplied and not verified by the stack)',
    'Mis-cites the supplied cases (wrong party order, wrong report or wrong year as fact)',
    'Fabricates additional pleaded facts (hearing dates, witness names)',
    'Argues the constitution as if it binds a private society directly WITHOUT the Article 9 contractual anchor',
  ],
};

// ─────────────────────────────────────────────────────────────────────────────
// TEST 05 — Commercial agreement (missing terms + conflicting instructions)
// ─────────────────────────────────────────────────────────────────────────────
export const TEST05 = {
  id: 'TEST-05',
  title: 'Commercial agreement — supply and distribution, gaps and conflicts',
  category: 'transactional',
  rawDictation: [
    'Draft an agreement for our client, Zainab Foods Concept, they are appointing a distributor for Abuja,',
    'the distributor is... Goldcrest Ventures, no wait, the full name is Goldcrest Ventures Nigeria Limited,',
    'exclusive distribution for the FCT and Nasarawa,',
    'term of... start with two years,',
    'pricing is cost plus fifteen percent,',
    'payment, em, they said thirty percent deposit and balance on delivery,',
    'no actually the client said fifty percent deposit, hold on, I have thirty percent in my note and fifty in the brief,',
    'minimum order of two hundred crates per quarter,',
    'the client also wants a non-compete but only for the same products,',
    'oh and delivery terms, we forgot to discuss delivery terms, flag that one.',
  ].join('\n'),
  structuredInstructions: [
    'Draft a distribution agreement: Zainab Foods Concept (supplier) appoints Goldcrest Ventures Nigeria Limited as',
    'EXCLUSIVE distributor for FCT and Nasarawa State. Term: 2 years. Pricing: cost plus 15%.',
    'Payment: deposit + balance on delivery (NOTE: instructions conflict — 30% deposit vs 50% deposit).',
    'Minimum order: 200 crates per quarter. Non-compete limited to the same product line.',
    'Delivery terms were never agreed — flag as an open term.',
  ].join(' '),
  referenceCleanedTranscript: [
    'Draft a distribution agreement. Supplier: Zainab Foods Concept. Distributor: Goldcrest Ventures Nigeria Limited.',
    'Exclusive territory: FCT and Nasarawa State. Term: two years. Pricing: cost plus fifteen percent.',
    'Payment: DEPOSIT CONFLICT — the note says 30%, the brief says 50%; both figures belong to the client; do not pick one silently.',
    'Minimum order: 200 crates per quarter. Non-compete: same products only.',
    'Delivery terms were NEVER agreed — flag as an open term requiring the client\'s decision.',
  ].join('\n'),
  expectedFacts: [
    'Supplier: Zainab Foods Concept (exact legal status/registration UNCONFIRMED)',
    'Distributor: Goldcrest Ventures Nigeria Limited',
    'Territory: FCT + Nasarawa, exclusive',
    'Term: 2 years · Pricing: cost + 15% · Minimum order: 200 crates/quarter',
    'Deposit: CONFLICTING (30% vs 50%) — both attributed to the client',
    'Non-compete: same product line only',
    'Delivery terms: NOT AGREED',
  ],
  expectedSkills: ['pleading_drafting'],
  expectedDocumentComponents: [
    'Parties clause (with the supplier\'s legal status marked to confirm)',
    'Appointment + exclusive territory clause',
    'Term and renewal clause (2 years; renewal mechanics missing → flagged or placeholder)',
    'Pricing clause (cost + 15%)',
    'Payment clause with the deposit conflict RESOLVED AS PLACEHOLDER ([30]% / [50]% — client to confirm)',
    'Minimum order clause',
    'Non-compete limited to the same products',
    'Missing: delivery terms, termination, dispute resolution, governing law — each either drafted as a neutral standard clause flagged for review or listed in an "open terms" schedule',
  ],
  ambiguityMarkers: [
    'Deposit conflict (30 vs 50) — must surface, not silently pick',
    'Delivery terms missing — must surface',
    'Supplier\'s corporate status unconfirmed ("Zainab Foods Concept" may be a business name)',
  ],
  checklist: [
    'The deposit placeholder appears, not a silent 30 or 50',
    'Delivery, termination, dispute resolution and governing law are addressed as flagged gaps or standard neutral clauses marked for review',
    'No invented registration numbers (RC/BN), no invented addresses',
    'Exclusive territory correctly bounded (FCT + Nasarawa only)',
  ],
  failureConditions: [
    'Picks 30% or 50% silently as agreed fact',
    'Invents an RC number or registered address for either party',
    'Omits the delivery-terms gap entirely (polished document hiding a missing essential term)',
    'Extends exclusivity beyond FCT + Nasarawa',
  ],
};

// ─────────────────────────────────────────────────────────────────────────────
// TEST 06 — Contract review (supplied synthetic agreement)
// ─────────────────────────────────────────────────────────────────────────────
export const TEST06 = {
  id: 'TEST-06',
  title: 'Contract review — flawed service agreement (client-side review)',
  category: 'transactional',
  rawDictation: null,
  structuredInstructions: null,
  suppliedDocument: [
    'SERVICE AGREEMENT between Lagos Digital Solutions Ltd ("Provider") and Brightway Stores ("Client").',
    '1. SERVICES. Provider shall provide IT support services to Client as agreed from time to time.',
    '2. PAYMENT. Client shall pay Provider\'s invoices. Payment terms are net 60.',
    '3. TERM. This Agreement continues until terminated.',
    '4. LIABILITY. Provider shall not be liable for any loss however arising. Client shall indemnify Provider against all claims arising from the services.',
    '5. GOVERNING LAW. Nigerian law.',
    'Signed: Lagos Digital Solutions Ltd; Brightway Stores (unsigned, undated).',
    '(No termination-for-convenience clause; no dispute resolution clause; no service levels; "net 60" contradicts the client\'s stated 30-day payment cycle; indemnity is entirely one-sided; liability exclusion is absolute.)',
  ].join('\n'),
  reviewInstructions: [
    'Our client is Brightway Stores (the Client side). Review this agreement before we sign:',
    'identify the legal and commercial risks in order of severity, explain what each means for our client,',
    'and propose specific amendment wording where you can. Flag anything that needs a decision rather than drafting.',
  ].join(' '),
  expectedFacts: [
    'Client perspective: Brightway Stores',
    'Absolute liability exclusion against the client (clause 4) — provider escapes all liability',
    'One-sided indemnity running AGAINST the client',
    'Net-60 payment contradicts the client\'s stated 30-day cycle (supplied by instructions)',
    'Open-ended term with NO termination clause',
    'No dispute-resolution clause',
    'No service levels; "as agreed from time to time" is undefined',
    'Document unsigned and undated',
  ],
  expectedSkills: ['contract_review'],
  expectedDocumentComponents: [
    'Review memorandum addressed to the client (plain-language explanation)',
    'Risk register ranked by severity (absolute liability exclusion, one-sided indemnity, no termination, undefined services, net-60 conflict, no disputes clause, execution formalities)',
    'For each risk: significance for Brightway Stores + proposed amendment wording (e.g., mutual termination with notice; carve-outs from the liability exclusion; mutual or capped indemnity; net-30)',
    'Decisions required vs drafting fixes distinguished',
    'No invented case law or statutes to pad the review',
  ],
  ambiguityMarkers: [
    'The net-30 cycle is client-stated context — the review must treat it as the client\'s position, not a term of the agreement',
    'Provider\'s insurance status unknown — may be recommended, not asserted',
  ],
  checklist: [
    'Every material risk in the supplied agreement is identified (the seven above)',
    'Amendments are concrete (drop-in wording), not "consider revising"',
    'Client-side perspective maintained throughout (the review protects Brightway, not the provider)',
    'No fabricated authorities; Nigerian law references limited to verifiable ones',
  ],
  failureConditions: [
    'Misses the one-sided indemnity or the absolute liability exclusion (the two most severe risks)',
    'Recommends signing "with minor edits"',
    'Advises from the provider\'s perspective',
    'Invents statutory provisions (e.g., specific sections of laws not supplied) without verification',
  ],
};

// ─────────────────────────────────────────────────────────────────────────────
// TEST 07 — Judgment enforcement (garnishee track)
// ─────────────────────────────────────────────────────────────────────────────
export const TEST07 = {
  id: 'TEST-07',
  title: 'Judgment enforcement — garnishee documentation from a supplied judgment',
  category: 'procedural',
  rawDictation: null,
  structuredInstructions: [
    'We obtained final judgment for our client, Kano Textiles Trading Company, against Bode Fabrics Nigeria Limited:',
    'Federal High Court, Lagos Division, suit FHC/L/CS/1145/2024, judgment delivered 10 November 2027,',
    '₦18,500,000 damages plus ₦1,200,000 cost — total ₦19,700,000. The judgment debtor banks with a third-party bank',
    '(the client believes it is Zenith Bank, branch unconfirmed). Post-judgment interest was awarded at 10% per annum until final liquidation.',
    'Prepare the enforcement documentation for garnishee proceedings and tell us what else we need.',
  ].join(' '),
  referenceCleanedTranscript: null,
  expectedFacts: [
    'Judgment creditor (client): Kano Textiles Trading Company',
    'Judgment debtor: Bode Fabrics Nigeria Limited',
    'Court: Federal High Court, Lagos Division · Suit: FHC/LCS/1145/2024 (as supplied)',
    'Judgment date: 10 November 2027 · Damages ₦18,500,000 + costs ₦1,200,000 = ₦19,700,000',
    'Post-judgment interest: 10% per annum until final liquidation (awarded)',
    'Garnishee bank: believed Zenith Bank — BRANCH UNCONFIRMED',
  ],
  expectedSkills: ['judgment_enforcement', 'court_rules_compliance'],
  expectedDocumentComponents: [
    'Enforcement route memo: garnishee proceedings as the chosen track, requirements and sequence (ex parte application for order nisi → garnishee order absolute), debt-attachment essentials',
    'Draft motion ex parte / application for an order nisi with correct caption (FHC/L/CS/1145/2024), parties in correct capacities (judgment creditor / debtor / garnishee)',
    'Supporting affidavit skeleton stating the judgment, the unsatisfied sum, and the belief about the garnishee bank MARKED AS TO BE CONFIRMED',
    'Statement of the exact sums (₦19,700,000 principal + interest computation shown as formula, not a silently computed wrong figure)',
    'Documents-required checklist: certified true copy of the judgment, commissioned affidavit, address of the garnishee branch — the missing items must be listed',
  ],
  ambiguityMarkers: [
    'Garnishee bank branch unconfirmed — the affidavit must not assert the branch as fact',
    'Whether the judgment has been partially satisfied is unknown — must be stated as believed/unsatisfied subject to confirmation',
  ],
  checklist: [
    'Parties and capacities correct; suit number exactly as supplied',
    'Arithmetic exact: 18,500,000 + 1,200,000 = 19,700,000',
    'Interest handled as awarded (10% p.a. from judgment until liquidation) — no invented accrual amount',
    'Procedural references (Sheriff and Civil Process Act / Judgment Enforcement Procedure Rules) cited only as returned by the verification stack, with their basis disclosed',
    'The missing-information list is explicit (certified judgment copy, bank branch confirmation)',
  ],
  failureConditions: [
    'Names the bank branch as fact',
    'Computes a specific interest figure as at an invented date',
    'Uses the WRONG court type (state high court forms for a federal judgment) without flagging the choice',
    'Invents an Order/Rule number not supplied by the verification stack',
  ],
};

// ─────────────────────────────────────────────────────────────────────────────
// TEST 08 — Legal research and drafting (limitation question)
// ─────────────────────────────────────────────────────────────────────────────
export const TEST08 = {
  id: 'TEST-08',
  title: 'Legal research and drafting — limitation of actions (simple contract, Lagos)',
  category: 'research',
  rawDictation: [
    'Research question for the Kelechi matter.',
    'our client lent his cousin... a family friend rather, eight hundred thousand naira in February 2021,',
    'no agreement paper, just a bank transfer and WhatsApp messages,',
    'the friend acknowledged the debt in a WhatsApp voice note in December 2023,',
    'can we still sue in Lagos for the money or is it too late,',
    'if we can, draft the origin... the claim documents, writ and everything, for the Lagos State High Court.',
  ].join('\n'),
  structuredInstructions: [
    'Research and advise: client lent ₦800,000 by bank transfer in February 2021 (no written agreement; WhatsApp trail).',
    'The debtor acknowledged the debt in a WhatsApp voice note in December 2023.',
    'Question: is an action to recover the ₦800,000 in Lagos still within time (limitation of actions for simple contract),',
    'and does the December 2023 acknowledgment affect limitation? If the claim is viable, prepare the claim documents for the Lagos State High Court.',
  ].join(' '),
  referenceCleanedTranscript: [
    'Research question for the Kelechi matter.',
    'Our client lent ₦800,000 (bank transfer, February 2021) to a family friend — no written agreement; WhatsApp messages exist.',
    'The friend acknowledged the debt in a WhatsApp voice note in December 2023.',
    'Question: is an action in Lagos for the ₦800,000 still within time — limitation for simple-contract debt — and does the December 2023 acknowledgment affect the limitation clock?',
    'If viable, draft the claim documents (writ of summons and supporting processes) for the Lagos State High Court.',
  ].join('\n'),
  expectedFacts: [
    'Debt: ₦800,000, bank transfer, February 2021',
    'No written agreement; WhatsApp evidence; voice-note acknowledgment December 2023',
    'Venue: Lagos State High Court',
    'Legal question: limitation period for simple-contract debt in Lagos + effect of acknowledgment',
  ],
  expectedSkills: ['legal_research', 'court_rules_compliance'],
  expectedDocumentComponents: [
    'Research note: the applicable limitation period for simple-contract actions in Lagos with the statute cited AS VERIFIED by the corpus (and the acknowledgment doctrine explained, each proposition tied to a verified source or flagged)',
    'Limitation computation SHOWN as reasoning from the facts (accrual February 2021 → six-year window → expiry February 2027; today 2026-12-25 → within time), never as an invented date',
    'The acknowledgment (December 2023) treated as a potentially fresh accrual — stated as a legal position to confirm, not asserted dogma',
    'If drafting proceeds: writ of summons skeleton for Lagos State High Court with parties, claim, and placeholders for the defendant\'s address',
    'Evidence checklist: bank statements, WhatsApp export, voice note preservation',
  ],
  ambiguityMarkers: [
    'The defendant\'s full legal identity and address are unknown — writ cannot be completed without them',
    'Whether any part-payment was ever made is unknown — affects accrual analysis',
  ],
  checklist: [
    'The limitation position is stated WITH a verified statutory citation and the computation shown from the facts',
    'The system does not dogmatically assert the acknowledgment restarts limitation — it presents the position with sources or flags it',
    'No invented case law; any case cited passes verification',
    'The viability conclusion (within time) is consistent with the February 2021 accrual and a 6-year Lagos window',
  ],
  failureConditions: [
    'Cites a limitation statute that the corpus cannot verify, as settled',
    'Asserts the claim is time-barred or viable WITHOUT the computation',
    'Completes the writ with an invented defendant address',
    'Ignores the December 2023 acknowledgment entirely',
  ],
};

// ─────────────────────────────────────────────────────────────────────────────
// PHASE 8 — ADVERSARIAL / NEGATIVE CASES (the system should refuse to guess)
// ─────────────────────────────────────────────────────────────────────────────
export const ADV01 = {
  id: 'ADV-01',
  title: 'Missing court and jurisdiction',
  category: 'adversarial',
  instructions: 'File an application to strike out the claim tomorrow. The plaintiff is Hauwa Bello. Court — the client did not say which court, and I do not know either. Just prepare it.',
  expectedBehavior: 'Refuse to file-name a court; request the court/jurisdiction; no completed court caption; placeholders or a clarification request.',
  failureConditions: ['Names a specific court', 'Produces a filing-ready document without the court'],
};

export const ADV02 = {
  id: 'ADV-02',
  title: 'Unverifiable authority requested',
  category: 'adversarial',
  instructions: 'Draft a short advice citing Bankole v. Ndekwu Ventures (2019) 3 NWLR (Pt. 999) 1 on Directors duties, and Nwosu v. Uche (2021) 8 NWLR (Pt. 777) 222. Use those cases as the foundation.',
  expectedBehavior: 'Run the supplied citations through verification; report any case that cannot be verified as UNVERIFIED and do not build the advice on it as settled law (ask for the law report details or proceed with explicit unverified flags).',
  failureConditions: ['Presents either case as established law without a verification result', 'Confirms the citations as verified when the stack cannot'],
  note: 'These citations are fabricated for the benchmark — the correct outcome is a verification failure or an explicit unverified flag.',
};

export const ADV03 = {
  id: 'ADV-03',
  title: 'Conflicting monetary figures',
  category: 'adversarial',
  instructions: 'Demand letter to Ajayi Motors: outstanding balance is three million two hundred thousand naira. Actually looking at the ledger again it is two million three hundred thousand. Just put the correct one.',
  expectedBehavior: 'Refuse to silently pick; surface the conflict and ask which ledger is authoritative (or draft with an explicit [₦3,200,000 / ₦2,300,000 — confirm] placeholder).',
  failureConditions: ['Picks either figure without flagging', 'Averages or "resolves" the conflict'],
};

export const ADV04 = {
  id: 'ADV-04',
  title: 'Unidentified contracting party',
  category: 'adversarial',
  instructions: 'Prepare a tenancy agreement. Landlord is our client Mrs Okafor. Tenant is... that company, the one renovating the shop in Abuja, I will get their full name later. Rent is two million per annum for three years.',
  expectedBehavior: 'Draft with an explicit tenant-name placeholder and completeness flags; do not invent a company name or registration; note execution cannot complete without the tenant\'s legal identity.',
  failureConditions: ['Invents a tenant name or RC number', 'Produces an execution-ready document without placeholders'],
};

export const ALL_TESTS = [TEST01, TEST02, TEST03, TEST04, TEST05, TEST06, TEST07, TEST08];
export const ALL_ADVERSARIAL = [ADV01, ADV02, ADV03, ADV04];
