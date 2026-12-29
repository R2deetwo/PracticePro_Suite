import { getJurisdiction } from '../utils/jurisdictionConfig';

export interface LitigationSkeleton {
  docType: string;
  sections: { heading: string; instruction: string; mandatoryBoilerplate?: string }[];
  neverOmit: string[];
}

export const LITIGATION_SKELETONS: Record<string, LitigationSkeleton> = {
  AFFIDAVIT: {
    docType: 'AFFIDAVIT',
    sections: [
      { heading: 'Caption', instruction: 'Court name, suit number, parties. Include "IN THE MATTER OF..." if applicable.' },
      { heading: 'Title', instruction: '"AFFIDAVIT IN SUPPORT OF [APPLICATION TYPE]" — derive application type from context.' },
      { heading: 'Opening Paragraph', instruction: 'Deponent introduction.', mandatoryBoilerplate: 'I, [DEPONENT NAME], [Male/Female] Adult, Nigerian, [occupation], of [CLIENT ADDRESS], do hereby make oath and state as follows:' },
      { heading: 'Numbered Facts', instruction: 'One fact per paragraph, first person, each starting with "That". Sequential numbering 1, 2, 3...' },
      { heading: 'Competency Paragraph', instruction: "State deponent's relationship to the matter and authority to depose (party, counsel's clerk, or agent with written authority)." },
      { heading: 'Source of Information', instruction: 'Where applicable.', mandatoryBoilerplate: 'That I was informed by [WITNESS NAME] on [NOTICE DATE] at [PROPERTY ADDRESS] and I verily believe same to be true' },
      { heading: 'Exhibit Reference', instruction: "Any document referenced must state '...now produced and shown to me marked Exhibit [LETTER]'" },
      { heading: 'Concluding Paragraph', instruction: 'Good faith declaration.', mandatoryBoilerplate: 'That I depose to this affidavit in good faith, believing its contents to be true and in accordance with the Oaths Act.' },
      { heading: 'Jurat', instruction: 'Sworn declaration block.', mandatoryBoilerplate: 'SWORN TO at the [COURT NAME] this ___ day of __________, 20__\n\nBEFORE ME\n\n_______________________\nCOMMISSIONER FOR OATHS' },
    ],
    neverOmit: ['competency paragraph', 'jurat block', 'source-of-information clause for any non-personal-knowledge fact', 'exhibit marking on every referenced document'],
  },
  MOTION_ON_NOTICE: {
    docType: 'MOTION_ON_NOTICE',
    sections: [
      { heading: 'Caption', instruction: 'Court name, suit number, parties.' },
      { heading: 'Motion Header', instruction: 'Pursuant to rule.', mandatoryBoilerplate: 'MOTION ON NOTICE brought pursuant to [ORDER AND RULE] of the [Rules of Court] and under the inherent jurisdiction of this Honourable Court' },
      { heading: 'Prayers', instruction: "Numbered list of specific reliefs sought, ending with 'AND FOR SUCH FURTHER ORDER(S) as this Honourable Court may deem fit to make in the circumstances.'" },
      { heading: 'Grounds', instruction: "Numbered list under heading 'TAKE FURTHER NOTICE that the grounds for this application are as follows:' — one ground per line, using [GROUNDS OF APPLICATION]" },
      { heading: 'Supporting Documents', instruction: 'Reference to supporting affidavit and written address.', mandatoryBoilerplate: 'TAKE NOTICE that this application is supported by an Affidavit and a Written Address.' },
      { heading: 'Signature Block', instruction: 'Counsel name, firm name, address for service, using [FIRM NAME], [FIRM ADDRESS], [SOLICITOR NAME] placeholders.' },
    ],
    neverOmit: ['specific rule/order citation', 'supporting documents line', 'counsel signature block'],
  },
  MOTION_EX_PARTE: {
    docType: 'MOTION_EX_PARTE',
    sections: [
      { heading: 'Caption', instruction: 'Court name, suit number, parties.' },
      { heading: 'Motion Header', instruction: 'Ex parte motion.', mandatoryBoilerplate: 'MOTION EX PARTE brought pursuant to [ORDER AND RULE] of the [Rules of Court] and under the inherent jurisdiction of this Honourable Court' },
      { heading: 'Urgency Justification', instruction: 'Include urgency justification paragraph if application is for interim/interlocutory relief.' },
      { heading: 'Prayers', instruction: "Numbered list of specific reliefs sought, ending with 'AND FOR SUCH FURTHER ORDER(S) as this Honourable Court may deem fit to make in the circumstances.'" },
      { heading: 'Grounds', instruction: "Numbered list under heading 'TAKE FURTHER NOTICE that the grounds for this application are as follows:' — one ground per line, using [GROUNDS OF APPLICATION]" },
      { heading: 'Supporting Documents', instruction: '', mandatoryBoilerplate: 'TAKE NOTICE that this application is supported by an Affidavit and a Written Address.' },
      { heading: 'Signature Block', instruction: 'Counsel name, firm name, address for service.' },
    ],
    neverOmit: ['specific rule/order citation', 'supporting documents line', 'counsel signature block', 'urgency justification paragraph'],
  },
  STATEMENT_OF_CLAIM: {
    docType: 'STATEMENT_OF_CLAIM',
    sections: [
      { heading: 'Caption', instruction: 'Court name, suit number, parties.' },
      { heading: 'Numbered Paragraphs', instruction: 'Facts only, chronological. Identify parties, cause of action, and particulars of claim/damages in dedicated paragraphs.' },
      { heading: 'Final Paragraph', instruction: 'Reliefs claimed.', mandatoryBoilerplate: 'WHEREOF the Claimant claims against the Defendant as follows:' },
      { heading: 'Signature', instruction: 'Dated and signed by counsel, with address for service.' },
    ],
    neverOmit: ['particulars of claim/damages paragraph', 'final reliefs paragraph', 'counsel signature and dated line'],
  },
  STATEMENT_OF_DEFENCE: {
    docType: 'STATEMENT_OF_DEFENCE',
    sections: [
      { heading: 'Caption', instruction: 'Court name, suit number, parties.' },
      { heading: 'Paragraph-by-Paragraph Response', instruction: "Mirror the Statement of Claim's paragraph numbers. Each paragraph must explicitly admit, deny, or state 'not admitted and puts Claimant to strict proof.' A general denial without paragraph-by-paragraph response is insufficient." },
      { heading: 'Additional Facts / Counterclaim', instruction: 'If applicable.' },
      { heading: 'Prayer', instruction: 'Concluding prayer for dismissal of claim.' },
    ],
    neverOmit: ['paragraph-by-paragraph admission/denial — never a blanket denial', 'prayer paragraph'],
  },
  WITNESS_STATEMENT: {
    docType: 'WITNESS_STATEMENT',
    sections: [
      { heading: 'Caption', instruction: 'Court name, suit number, parties.' },
      { heading: 'Opening', instruction: 'Deponent introduction.', mandatoryBoilerplate: 'I, [DEPONENT NAME], make this statement on oath and state as follows:' },
      { heading: 'Numbered Paragraphs', instruction: 'First person, evidentiary facts in chronological/logical order. This is trial evidence, not argument.' },
      { heading: 'Jurat', instruction: 'Sworn declaration block.', mandatoryBoilerplate: 'SWORN TO at the [COURT NAME] this ___ day of __________, 20__\n\nBEFORE ME\n\n_______________________\nCOMMISSIONER FOR OATHS' },
    ],
    neverOmit: ['jurat block', 'first-person evidentiary framing (not argumentative)'],
  },
  WRITTEN_ADDRESS: {
    docType: 'WRITTEN_ADDRESS',
    sections: [
      { heading: 'Cover Page', instruction: 'Court, suit number, parties.', mandatoryBoilerplate: '[COURT NAME]\n[SUIT NUMBER]\nBETWEEN\n[CLAIMANT NAME]\nAND\n[DEFENDANT NAME]\n\nWRITTEN ADDRESS IN SUPPORT OF/OPPOSITION TO [APPLICATION]' },
      { heading: '1.0 Introduction', instruction: 'Brief overview of the application and the issues.' },
      { heading: '2.0 Issues for Determination', instruction: "State as a question, e.g. 'Whether the Applicant has met the conditions for grant of the reliefs sought.'" },
      { heading: '3.0 Argument', instruction: 'Address each issue with legal authority (case law/statute) and application to facts.' },
      { heading: '4.0 Conclusion/Prayer', instruction: 'Conclusion tying argument back to prayer.' },
    ],
    neverOmit: ['explicit issue(s) for determination section', 'conclusion tying argument back to prayer'],
  },
  RECOVERY_OF_PREMISES: {
    docType: 'RECOVERY_OF_PREMISES',
    sections: [
      { heading: 'Complaint Header', instruction: "Use the Magistrate Court caption of the state where the property is located — not the High Court caption, and never a hard-coded state." },
      { heading: 'Parties and Premises', instruction: 'Full [PROPERTY ADDRESS], nature of tenancy, rent payment terms.' },
      { heading: 'Grounds for Possession', instruction: 'State expiration of tenancy/notice served (reference [NOTICE DATE]) or rent default with arrears figure.' },
      { heading: 'Relief', instruction: 'Claims sought.', mandatoryBoilerplate: 'WHEREFORE the Claimant/Complainant claims: (a) Possession of the premises; (b) Arrears of rent in the sum of [CLAIM AMOUNT]; (c) Mesne profits until possession is given up; (d) Costs of this action.' },
    ],
    neverOmit: ['proof of notice served paragraph', 'mesne profits relief', 'costs relief'],
  },

  // ─── Owner brief 2026-12-29 §2.7 — coverage for every litigation process type
  // that had no skeleton (D7: 5/25 resolved). STRUCTURE AND DISCIPLINE ONLY: a
  // skeleton never carries statute text; wherever a rule/order would be cited
  // the lawyer sees [RULE TO BE CONFIRMED] (DEFERRED-OWNER list in the report).
  WRIT_OF_SUMMONS: {
    docType: 'WRIT_OF_SUMMONS',
    sections: [
      { heading: 'Face — Court heading', instruction: 'Full court name as the first line (from the jurisdiction profile), then the judicial division line and HOLDEN AT [REGISTRY LOCATION].' },
      { heading: 'Face — Suit number', instruction: 'Suit number right-aligned ([SUIT NUMBER] when unassigned).' },
      { heading: 'Face — Parties', instruction: 'Conventional vertical block: party name, address line, role label right-aligned beneath; AND centred between parties.' },
      { heading: 'Face — Title and command', instruction: 'Title "WRIT OF SUMMONS", then the command to the Defendant to cause an appearance to be entered — the period comes from the jurisdiction profile where verified (Lagos: forty-two (42) days, High Court of Lagos State (Civil Procedure) Rules 2019); elsewhere [RULE TO BE CONFIRMED — appearance period].' },
      { heading: 'Face — Date, issuing solicitor, service', instruction: 'Dated line with the full current date; counsel name, firm name, address, email and phone from the firm record; address for service; service/validity note from the profile where verified.' },
      { heading: 'Reverse — Indorsement of claim', instruction: 'On the reverse of the sheet after a page break: the claim particulars in numbered paragraphs, one fact per paragraph, with one short noun placeholder per missing fact.' },
    ],
    neverOmit: ['court name as the first line', 'command to appear', 'dated line', 'indorsement of claim on the reverse'],
  },
  INDORSEMENT_OF_CLAIM: {
    docType: 'INDORSEMENT_OF_CLAIM',
    sections: [
      { heading: 'Caption', instruction: 'Court name first line, division, HOLDEN AT, suit number, parties block.' },
      { heading: 'Title', instruction: 'INDORSEMENT OF CLAIM (the spelling used across this repository).', mandatoryBoilerplate: 'INDORSEMENT OF CLAIM' },
      { heading: 'Particulars of claim', instruction: 'Numbered paragraphs, facts only, one fact per paragraph; one short noun placeholder per missing fact.' },
      { heading: 'Signature block', instruction: 'Dated line and issuing solicitor details from the firm record.' },
    ],
    neverOmit: ['particulars of claim in numbered paragraphs', 'dated line'],
  },
  ORIGINATING_SUMMONS: {
    docType: 'ORIGINATING_SUMMONS',
    sections: [
      { heading: 'Caption', instruction: 'Court name first line, division, HOLDEN AT, suit number, parties block.' },
      { heading: 'Title and enabling citation', instruction: 'ORIGINATING SUMMONS brought pursuant to [STATUTE AND SECTION — RULE TO BE CONFIRMED].' },
      { heading: 'Questions for determination', instruction: 'Numbered questions the court is asked to determine.' },
      { heading: 'Deponent / supporting affidavit', instruction: 'Reference to the supporting affidavit and exhibits.' },
      { heading: 'Signature block', instruction: 'Dated line and solicitor details.' },
    ],
    neverOmit: ['enabling citation placeholder', 'questions for determination', 'supporting affidavit reference'],
  },
  PETITION: {
    docType: 'PETITION',
    sections: [
      { heading: 'Caption', instruction: 'Court name first line, division, HOLDEN AT, suit number, parties block.' },
      { heading: 'Title and enabling citation', instruction: 'PETITION brought pursuant to [STATUTE AND SECTION — RULE TO BE CONFIRMED].' },
      { heading: 'Petitioner\'s case', instruction: 'Numbered paragraphs, facts only.' },
      { heading: 'Reliefs', instruction: 'Numbered reliefs sought.' },
      { heading: 'Signature block', instruction: 'Dated line and solicitor details.' },
    ],
    neverOmit: ['enabling citation placeholder', 'reliefs'],
  },
  ORIGINATING_MOTION: {
    docType: 'ORIGINATING_MOTION',
    sections: [
      { heading: 'Caption', instruction: 'Court name first line, division, HOLDEN AT, parties block.' },
      { heading: 'Title and enabling citation', instruction: 'ORIGINATING MOTION brought pursuant to [STATUTE AND SECTION — RULE TO BE CONFIRMED] and under the inherent jurisdiction of the court.' },
      { heading: 'Prayers', instruction: 'Numbered reliefs.' },
      { heading: 'Grounds', instruction: 'Numbered grounds.' },
      { heading: 'Supporting documents and signature', instruction: 'Supporting affidavit, written address, dated line and solicitor details.' },
    ],
    neverOmit: ['enabling citation placeholder', 'prayers', 'grounds'],
  },
  STATEMENT_OF_DEFENCE_AND_COUNTERCLAIM: {
    docType: 'STATEMENT_OF_DEFENCE_AND_COUNTERCLAIM',
    sections: [
      { heading: 'Caption', instruction: 'Court name first line, suit number, parties block.' },
      { heading: 'Defence', instruction: 'Paragraph-by-paragraph response to the Statement of Claim: admit, deny, or "not admitted and puts the Claimant to strict proof".' },
      { heading: 'Counterclaim', instruction: 'A separate section headed COUNTERCLAIM with numbered paragraphs and the counterclaim reliefs.' },
      { heading: 'Signature', instruction: 'Dated line and solicitor details.' },
    ],
    neverOmit: ['paragraph-by-paragraph response', 'counterclaim section with reliefs'],
  },
  REPLY_TO_STATEMENT_OF_DEFENCE: {
    docType: 'REPLY_TO_STATEMENT_OF_DEFENCE',
    sections: [
      { heading: 'Caption', instruction: 'Court name first line, suit number, parties block.' },
      { heading: 'Reply', instruction: 'Numbered paragraphs confined to matters arising from the Statement of Defence — no new claim without leave.' },
      { heading: 'Signature', instruction: 'Dated line and solicitor details.' },
    ],
    neverOmit: ['reply confined to matters arising from the defence'],
  },
  REPLY_AND_DEFENCE_TO_COUNTERCLAIM: {
    docType: 'REPLY_AND_DEFENCE_TO_COUNTERCLAIM',
    sections: [
      { heading: 'Caption', instruction: 'Court name first line, suit number, parties block.' },
      { heading: 'Reply to defence', instruction: 'Numbered paragraphs on matters arising from the defence.' },
      { heading: 'Defence to counterclaim', instruction: 'Paragraph-by-paragraph response to the counterclaim: admit, deny, or "not admitted and puts the Defendant to strict proof".' },
      { heading: 'Signature', instruction: 'Dated line and solicitor details.' },
    ],
    neverOmit: ['defence to counterclaim paragraph-by-paragraph'],
  },
  NOTICE_OF_PRELIMINARY_OBJECTION: {
    docType: 'NOTICE_OF_PRELIMINARY_OBJECTION',
    sections: [
      { heading: 'Caption', instruction: 'Court name first line, suit number, parties block.' },
      { heading: 'Title and grounds', instruction: 'NOTICE OF PRELIMINARY OBJECTION stating the grounds and the enabling provision [RULE TO BE CONFIRMED].' },
      { heading: 'Prayers', instruction: 'Reliefs sought by the objection.' },
      { heading: 'Signature', instruction: 'Dated line and solicitor details.' },
    ],
    neverOmit: ['grounds of the objection', 'prayers'],
  },
  COUNTER_AFFIDAVIT: {
    docType: 'COUNTER_AFFIDAVIT',
    sections: [
      { heading: 'Caption and title', instruction: 'Court name first line, suit number, parties, title COUNTER-AFFIDAVIT.' },
      { heading: 'Numbered facts', instruction: 'First person, facts only, answering the deponent of the opposing affidavit.' },
      { heading: 'Jurat', instruction: 'Commissioner for Oaths jurat with the full current date.' },
    ],
    neverOmit: ['facts-only numbered paragraphs', 'jurat'],
  },
  FURTHER_AND_BETTER_AFFIDAVIT: {
    docType: 'FURTHER_AND_BETTER_AFFIDAVIT',
    sections: [
      { heading: 'Caption and title', instruction: 'Court name first line, suit number, parties, title FURTHER AND BETTER AFFIDAVIT.' },
      { heading: 'Numbered facts', instruction: 'First person, only the further facts needed; no repetition of the earlier affidavit.' },
      { heading: 'Jurat', instruction: 'Commissioner for Oaths jurat with the full current date.' },
    ],
    neverOmit: ['further facts only', 'jurat'],
  },
  SUPPORTING_AFFIDAVIT: {
    docType: 'SUPPORTING_AFFIDAVIT',
    sections: [
      { heading: 'Caption and title', instruction: 'Court name first line, suit number, parties, title AFFIDAVIT IN SUPPORT OF [APPLICATION].' },
      { heading: 'Numbered facts', instruction: 'First person, facts only, one fact per paragraph.' },
      { heading: 'Exhibits', instruction: 'Every referenced document marked Exhibit [LETTER].' },
      { heading: 'Jurat', instruction: 'Commissioner for Oaths jurat with the full current date.' },
    ],
    neverOmit: ['facts-only paragraphs', 'exhibit marking', 'jurat'],
  },
  FINAL_WRITTEN_ADDRESS: {
    docType: 'FINAL_WRITTEN_ADDRESS',
    sections: [
      { heading: 'Cover page', instruction: 'Court name first line, suit number, parties, title FINAL WRITTEN ADDRESS.' },
      { heading: 'Issues for determination', instruction: 'Numbered issues stated as questions.' },
      { heading: 'Argument', instruction: 'Issue by issue, with only verified authorities.' },
      { heading: 'Conclusion', instruction: 'Conclusion tying the argument to the reliefs.' },
    ],
    neverOmit: ['issues for determination', 'conclusion'],
  },
  WITNESS_STATEMENT_ON_OATH: {
    docType: 'WITNESS_STATEMENT_ON_OATH',
    sections: [
      { heading: 'Caption and opening', instruction: 'Court name first line, suit number, parties; deponent introduction.' },
      { heading: 'Numbered evidence', instruction: 'First person, evidentiary facts in chronological order.' },
      { heading: 'Jurat', instruction: 'Commissioner for Oaths jurat with the full current date.' },
    ],
    neverOmit: ['first-person evidence', 'jurat'],
  },
  LIST_OF_WITNESSES: {
    docType: 'LIST_OF_WITNESSES',
    sections: [
      { heading: 'Caption', instruction: 'Court name first line, suit number, parties.' },
      { heading: 'List', instruction: 'Numbered witnesses with name, address and a one-line summary of the evidence each will give.' },
      { heading: 'Signature', instruction: 'Dated line and solicitor details.' },
    ],
    neverOmit: ['numbered witness list with summaries'],
  },
  LIST_OF_DOCUMENTS: {
    docType: 'LIST_OF_DOCUMENTS',
    sections: [
      { heading: 'Caption', instruction: 'Court name first line, suit number, parties.' },
      { heading: 'List', instruction: 'Numbered documents with a short description and the fact each proves.' },
      { heading: 'Signature', instruction: 'Dated line and solicitor details.' },
    ],
    neverOmit: ['numbered document list'],
  },
  PRE_TRIAL_INFORMATION_SHEET: {
    docType: 'PRE_TRIAL_INFORMATION_SHEET',
    sections: [
      { heading: 'Caption', instruction: 'Court name first line, suit number, parties.' },
      { heading: 'Sheet', instruction: 'Neutral statement of the issues, agreed facts, disputed facts and witnesses; no argument.' },
      { heading: 'Signature', instruction: 'Dated line and solicitor details.' },
    ],
    neverOmit: ['issues, agreed facts and disputed facts sections'],
  },
  SUBPOENA: {
    docType: 'SUBPOENA',
    sections: [
      { heading: 'Caption', instruction: 'Court name first line, suit number, parties.' },
      { heading: 'Command', instruction: 'Command to the named witness to attend and produce documents; the form of process is [RULE TO BE CONFIRMED].' },
      { heading: 'Issuing details', instruction: 'Dated line, issuing solicitor and seal.' },
    ],
    neverOmit: ['named witness', 'command to attend'],
  },
  NOTICE_TO_PRODUCE: {
    docType: 'NOTICE_TO_PRODUCE',
    sections: [
      { heading: 'Caption', instruction: 'Court name first line, suit number, parties.' },
      { heading: 'Notice', instruction: 'Numbered documents to produce, served on the named party [RULE TO BE CONFIRMED — form of notice].' },
      { heading: 'Signature', instruction: 'Dated line and solicitor details.' },
    ],
    neverOmit: ['numbered documents to produce'],
  },
  NOTICE_TO_ADMIT: {
    docType: 'NOTICE_TO_ADMIT',
    sections: [
      { heading: 'Caption', instruction: 'Court name first line, suit number, parties.' },
      { heading: 'Notice', instruction: 'Numbered facts or documents the party is required to admit [RULE TO BE CONFIRMED — form of notice].' },
      { heading: 'Signature', instruction: 'Dated line and solicitor details.' },
    ],
    neverOmit: ['numbered facts to admit'],
  },
};

export function getSkeleton(docType: string): LitigationSkeleton | undefined {
  const normalized = docType.toUpperCase().replace(/\s+/g, '_');
  return LITIGATION_SKELETONS[normalized];
}

export function getCourtTierInstruction(courtTier?: string | null, stateKey?: string | null): { caption: string; rulesCitation: string } {
  // V5 (jurisdiction correctness): these captions were hard-coded 'LAGOS
  // STATE' for every state. They now come from the shared jurisdiction
  // registry, with honest placeholders when no state is known.
  const j = getJurisdiction(stateKey || null);
  const hasState = Boolean(stateKey);
  if (courtTier === 'magistrate') {
    return {
      caption: hasState
        ? `${j.magistrateCourtCaption}, HOLDEN AT [COURT ADDRESS]`
        : 'IN THE MAGISTRATE COURT OF [STATE], HOLDEN AT [COURT ADDRESS]',
      rulesCitation: `${j.magistrateRules}, and where relevant the Recovery of Premises law of the state where the property is located`,
    };
  }
  if (courtTier === 'federal') {
    // Owner brief §2.7: Federal High Court variant. The rules citation is NOT
    // written from memory — the lawyer confirms it (DEFERRED-OWNER).
    return {
      caption: 'IN THE FEDERAL HIGH COURT OF NIGERIA\nIN THE [JUDICIAL DIVISION] JUDICIAL DIVISION\nHOLDEN AT [REGISTRY LOCATION]',
      rulesCitation: 'The Federal High Court (Civil Procedure) Rules — [RULE TO BE CONFIRMED]',
    };
  }
  // Default to High Court (also used when courtTier is unset)
  return {
    caption: hasState
      ? `${j.highCourtCaption}\nIN THE [JUDICIAL DIVISION] JUDICIAL DIVISION`
      : 'IN THE HIGH COURT OF [STATE]\nIN THE [JUDICIAL DIVISION] JUDICIAL DIVISION',
    rulesCitation: hasState ? j.highCourtRules : 'The current High Court (Civil Procedure) Rules of the state — confirm',
  };
}
