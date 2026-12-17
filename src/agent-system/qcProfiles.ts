/**
 * QC profiles per document category — Layer 4 (Quality & Verification).
 *
 * Each profile encodes what "court-ready" means for that category, derived
 * from the existing drafting assets in this repo (ALOA_PRECISION_PROTOCOL
 * document structures, DRAFT_QUALITY_BAR, LITIGATION_SKELETONS) and the RPC
 * ethical boundary (no guaranteed outcomes). Checks are deterministic so the
 * same draft always gets the same score — a prerequisite for regression
 * testing in the continuous-improvement loop.
 *
 * No imports: unit-tested with Node's native TypeScript runner.
 */

export type DocumentCategory =
  | 'contract'
  | 'affidavit'
  | 'written_address'
  | 'legal_opinion'
  | 'business_report'
  | 'court_process';

export const DOCUMENT_CATEGORIES: readonly DocumentCategory[] = [
  'contract',
  'affidavit',
  'written_address',
  'legal_opinion',
  'business_report',
  'court_process',
];

export const CATEGORY_LABELS: Record<DocumentCategory, string> = {
  contract: 'Contract / Agreement',
  affidavit: 'Affidavit / Statutory Declaration',
  written_address: 'Written Address / Submission',
  legal_opinion: 'Legal Opinion',
  business_report: 'Business / Analysis Report',
  court_process: 'Court Process / Notice',
};

/** Sub-type for the court_process profile: letter notices vs court filings. */
export type CourtProcessSubType = 'notice' | 'motion' | 'pleading' | 'originating_process';

export type QcSeverity = 'critical' | 'major' | 'minor';
export type QcCheckKind = 'present' | 'absent' | 'min_count' | 'placeholder_quality';

export interface QcCheck {
  id: string;
  label: string;
  severity: QcSeverity;
  kind: QcCheckKind;
  /** Regex for present/absent/min_count (min_count counts matches). */
  pattern?: RegExp;
  /** Minimum match count for min_count. */
  min?: number;
  /** Restrict to court_process sub-types; undefined = every sub-type. */
  appliesTo?: readonly CourtProcessSubType[];
  message: string;
}

export interface QcProfile {
  key: DocumentCategory;
  label: string;
  version: string;
  passingScore: number;
  checks: readonly QcCheck[];
}

export const QC_PROFILE_VERSION = 'qc-v1';
export const DEFAULT_PASSING_SCORE = 70;

export const SEVERITY_WEIGHT: Record<QcSeverity, number> = {
  critical: 15,
  major: 8,
  minor: 3,
};

// ─── Shared checks ──────────────────────────────────────────────────────────

const HTML_ONLY: QcCheck = {
  id: 'html_paragraphs',
  label: 'Body is wrapped in HTML paragraphs (DraftPro renders raw HTML)',
  severity: 'critical',
  kind: 'present',
  pattern: /<p[\s>]/i,
  message: 'Output must be raw HTML with <p> paragraphs — plain text or markdown will not render in DraftPro.',
};

const NO_FENCE: QcCheck = {
  id: 'no_markdown_fence',
  label: 'No markdown code fences',
  severity: 'critical',
  kind: 'absent',
  pattern: /```/,
  message: 'Remove ``` fences; the editor expects the HTML body only.',
};

const NO_FILLER: QcCheck = {
  id: 'no_conversational_filler',
  label: 'No introductory filler ("Here is the draft…")',
  severity: 'major',
  kind: 'absent',
  pattern: /^\s*(?:<p[^>]*>\s*)?(here is|below is|sure,?|certainly,?|i have (drafted|prepared)|i've (drafted|prepared)|as requested,? here)\b/im,
  message: 'Start directly with the date or caption; remove conversational filler.',
};

const PLACEHOLDERS: QcCheck = {
  id: 'placeholders_actionable',
  label: 'Every [PLACEHOLDER] is actionable and dates are not split',
  severity: 'major',
  kind: 'placeholder_quality',
  message: 'Use descriptive placeholders such as [TENANT\u2019S FULL NAME]; never [X] or split dates like [DAY] [MONTH] [YEAR].',
};

const NO_GUARANTEE: QcCheck = {
  id: 'no_guaranteed_outcome',
  label: 'No guaranteed or predetermined legal outcome (RPC)',
  severity: 'critical',
  kind: 'absent',
  pattern: /\b(guarantee[sd]?\b[^.\n]{0,40}\b(success|win|outcome|recovery|judgment)|will certainly (win|succeed|prevail)|assured of success|cannot lose)\b/i,
  message: 'Remove any guarantee of outcome — counsel must never promise results.',
};

const NUMBERED_PARAGRAPHS = (min: number, severity: QcSeverity, label: string): QcCheck => ({
  id: `numbered_paragraphs_min_${min}`,
  label,
  severity,
  kind: 'min_count',
  pattern: /(?:^|\n|>)\s*\d{1,3}[\.\)]\s+\S/g,
  min,
  message: `Operative paragraphs must be numbered — expected at least ${min} numbered paragraphs.`,
});

const DATE_PRESENT: QcCheck = {
  id: 'date_present',
  label: 'Document carries a date or [DATE] placeholder',
  severity: 'major',
  kind: 'present',
  pattern: /\[DATE\]|\b\d{1,2}(st|nd|rd|th)?\s+(day of\s+)?[A-Za-z]+,?\s+\d{4}\b/i,
  message: 'Letters, notices and processes must carry a date (use a single [DATE] placeholder when unknown).',
};

const SIGNATURE_BLOCK: QcCheck = {
  id: 'signature_block',
  label: 'Signature block present',
  severity: 'critical',
  kind: 'present',
  pattern: /_{5,}|\bsolicitor\b|\(counsel\)|\bcounsel\b|\byours faithfully\b|\bcommissioner for oaths\b/i,
  message: 'Add the closing/signature block (signature line, name, capacity, firm).',
};

// ─── Profiles ───────────────────────────────────────────────────────────────

export const QC_PROFILES: Record<DocumentCategory, QcProfile> = {
  contract: {
    key: 'contract',
    label: CATEGORY_LABELS.contract,
    version: QC_PROFILE_VERSION,
    passingScore: DEFAULT_PASSING_SCORE,
    checks: [
      HTML_ONLY,
      NO_FENCE,
      NO_FILLER,
      PLACEHOLDERS,
      NO_GUARANTEE,
      { id: 'agreement_title', label: 'Agreement title', severity: 'critical', kind: 'present', pattern: /\b(tenancy|lease|sale|services?|employment|loan|agency|partnership|joint venture|consultancy|non[- ]disclosure|confidentiality|supply|management|development)\s+(agreement|contract)\b|\bmemorandum of understanding\b|\bagreement\b/i, message: 'Add a clear agreement title.' },
      { id: 'parties_block', label: 'Parties block (BETWEEN … AND …)', severity: 'critical', kind: 'present', pattern: /\bbetween\b[\s\S]{0,600}?\b(and|&)\b/i, message: 'Add the parties block: BETWEEN [party] AND [party] with full descriptions.' },
      { id: 'recitals', label: 'Recitals (WHEREAS …)', severity: 'major', kind: 'present', pattern: /\bwhereas\b/i, message: 'Add recital paragraphs setting out the background.' },
      NUMBERED_PARAGRAPHS(3, 'critical', 'Operative clauses are numbered (min 3)'),
      { id: 'governing_law', label: 'Governing law clause', severity: 'critical', kind: 'present', pattern: /\bgoverning law\b|governed by (and construed in accordance with )?(the laws? of )?/i, message: 'Add a governing-law clause naming Nigerian law (and the relevant state where applicable).' },
      { id: 'dispute_resolution', label: 'Dispute resolution clause', severity: 'major', kind: 'present', pattern: /\bdispute|arbitration|mediation|jurisdiction of (the )?courts?\b/i, message: 'Add a dispute-resolution clause.' },
      { id: 'execution_block', label: 'Execution block (IN WITNESS WHEREOF / SIGNED)', severity: 'critical', kind: 'present', pattern: /\bin witness whereof\b|\bexecuted\b|\bhas caused (these presents|this agreement) to be signed\b|\bsigned by\b|\bsigned\b/i, message: 'Add an execution block.' },
      { id: 'witness_lines', label: 'Witness lines for the parties', severity: 'major', kind: 'present', pattern: /\bwitness(es)?\b|\bin the presence of\b/i, message: 'Add witness attestation lines for each executing party.' },
      { id: 'signature_count', label: 'Signature lines for all parties (min 2)', severity: 'major', kind: 'min_count', pattern: /_{5,}|\bsignature\b/gi, min: 2, message: 'Provide a signature line for every party.' },
      { id: 'defined_terms', label: 'Defined terms quoted on first use', severity: 'minor', kind: 'present', pattern: /\bhereinafter\b|\u201c[^\u201d]{2,80}\u201d/i, message: 'Quote defined terms on first use (e.g. \u201cthe Landlord\u201d).' },
    ],
  },

  affidavit: {
    key: 'affidavit',
    label: CATEGORY_LABELS.affidavit,
    version: QC_PROFILE_VERSION,
    passingScore: DEFAULT_PASSING_SCORE,
    checks: [
      HTML_ONLY,
      NO_FENCE,
      NO_FILLER,
      PLACEHOLDERS,
      NO_GUARANTEE,
      { id: 'court_caption', label: 'Court caption (IN THE … COURT)', severity: 'critical', kind: 'present', pattern: /\bin the\b[^.\n]{0,120}\b(court|tribunal)\b/i, message: 'Add the court caption from the jurisdictional context (IN THE [COURT], judicial division, holden at).' },
      { id: 'affidavit_title', label: 'Affidavit title (AFFIDAVIT OF …)', severity: 'critical', kind: 'present', pattern: /\baffidavit of\b|\bstatutory declaration\b/i, message: 'Add the title "AFFIDAVIT OF [PURPOSE]".' },
      { id: 'deponent_identification', label: 'Deponent identification (I, … Nigerian … of …)', severity: 'critical', kind: 'present', pattern: /\bi,\s*\S[\s\S]{2,160}?\b(nigerian|citizen|christian|muslim|occupation|of)\b/i, message: 'Identify the deponent: full name, gender, religion, occupation and address.' },
      NUMBERED_PARAGRAPHS(3, 'critical', 'Facts are in numbered paragraphs (min 3)'),
      { id: 'jurat', label: 'Jurat (SWORN TO at the Registry)', severity: 'critical', kind: 'present', pattern: /\bsworn to\b|\bjurat\b/i, message: 'Add the jurat: SWORN TO at the [COURT] Registry, [LOCATION] this [DATE].' },
      { id: 'commissioner_for_oaths', label: 'Commissioner for Oaths attestation', severity: 'critical', kind: 'present', pattern: /\bcommissioner for oaths\b/i, message: 'Add the Commissioner for Oaths attestation block.' },
      { id: 'before_me', label: 'BEFORE ME line', severity: 'major', kind: 'present', pattern: /\bbefore me\b/i, message: 'Add "BEFORE ME," above the Commissioner\u2019s signature line.' },
      DATE_PRESENT,
      { id: 'attestation_centred', label: 'Attestation block centred', severity: 'minor', kind: 'present', pattern: /text-align:\s*center/i, message: 'Centre the attestation block (text-align: center).' },
    ],
  },

  written_address: {
    key: 'written_address',
    label: CATEGORY_LABELS.written_address,
    version: QC_PROFILE_VERSION,
    passingScore: DEFAULT_PASSING_SCORE,
    checks: [
      HTML_ONLY,
      NO_FENCE,
      NO_FILLER,
      PLACEHOLDERS,
      NO_GUARANTEE,
      { id: 'address_title', label: 'Title identifies the address/submission', severity: 'critical', kind: 'present', pattern: /\b(written |final |closing |claimant'?s |defendant'?s |applicants?'? |respondents'? )?(address|submission|argument)s?\b/i, message: 'Title the document (e.g. CLAIMANT\u2019S WRITTEN ADDRESS).'},
      { id: 'court_caption', label: 'Court caption', severity: 'critical', kind: 'present', pattern: /\bin the\b[^.\n]{0,120}\b(court|tribunal)\b/i, message: 'Add the court caption.' },
      { id: 'opening', label: 'Formal opening ("May it please …" / "We submit …")', severity: 'major', kind: 'present', pattern: /\b(may it please|humbly (submit|address)|we submit|counsel submits|i submit|respectfully submit)/i, message: 'Open with the formal address convention.' },
      { id: 'issues', label: 'Issues for determination', severity: 'critical', kind: 'present', pattern: /\b(issue|question)s? (for|of) (determination|consideration)|\bissues\b|\bissue\b/i, message: 'State the issue(s) for determination.' },
      { id: 'argument', label: 'Argument / submission section', severity: 'critical', kind: 'present', pattern: /\b(argument|submission|analysis|grounds)\b/i, message: 'Include the argument/submission section.' },
      { id: 'authorities', label: 'Legal authorities cited', severity: 'major', kind: 'present', pattern: /\b(v|vs)\.\s|\bs\.\s*\d|\bsection \d|\b\(\d{4}\)\b|\bact\b|\brules\b/i, message: 'Cite statutory or judicial authority for each proposition.' },
      NUMBERED_PARAGRAPHS(3, 'major', 'Paragraphs are numbered (min 3)'),
      { id: 'conclusion', label: 'Conclusion / relief sought', severity: 'critical', kind: 'present', pattern: /\b(conclusion|wherefore|we (therefore )?(pray|urge|submit)|relief|urges? the (court|tribunal))\b/i, message: 'Conclude by stating the relief or order sought.' },
      { id: 'counsel_sign_off', label: 'Counsel sign-off', severity: 'major', kind: 'present', pattern: /\b(respectfully|humbly)\b|\bcounsel\b|\bfor:\s*\[/i, message: 'Sign off with counsel\u2019s name, firm and "for [party]".' },
    ],
  },

  legal_opinion: {
    key: 'legal_opinion',
    label: CATEGORY_LABELS.legal_opinion,
    version: QC_PROFILE_VERSION,
    passingScore: DEFAULT_PASSING_SCORE,
    checks: [
      HTML_ONLY,
      NO_FENCE,
      NO_FILLER,
      PLACEHOLDERS,
      NO_GUARANTEE,
      { id: 'opinion_title', label: 'Opinion title', severity: 'critical', kind: 'present', pattern: /\b(legal |written |formal )?opinion\b/i, message: 'Title the document as an opinion.' },
      { id: 'instructions_background', label: 'Instructions / background / facts', severity: 'critical', kind: 'present', pattern: /\b(instructions?|background|facts|brief|matter)\b/i, message: 'Record the instructions and the material facts.' },
      { id: 'issues', label: 'Issues addressed', severity: 'critical', kind: 'present', pattern: /\b(issue|question)s?\b/i, message: 'Set out the issue(s) on which the opinion is given.' },
      { id: 'law_analysis', label: 'Applicable law and analysis', severity: 'critical', kind: 'present', pattern: /\b(the law|applicable law|statute|section|case|held|considered|analysis|provision)\b/i, message: 'Analyse the applicable law and apply it to the facts.' },
      { id: 'conclusion', label: 'Conclusion / advice', severity: 'critical', kind: 'present', pattern: /\b(conclusion|we (advise|opine|are of the view)|in our (view|opinion)|accordingly)\b/i, message: 'State a clear conclusion or advice.' },
      { id: 'qualifications', label: 'Assumptions / qualifications stated', severity: 'major', kind: 'present', pattern: /\b(assum\w+|qualif\w+|subject to|caveat|verify|based (up)?on the (facts|information|instructions) (provided|given|received))\b/i, message: 'State the assumptions and qualifications the opinion rests on.' },
      { id: 'authorities', label: 'Authorities cited', severity: 'major', kind: 'present', pattern: /\b(v|vs)\.\s|\bs\.\s*\d|\bsection \d|\b\(\d{4}\)\b|\bact\b|\brules\b/i, message: 'Cite the statutes and cases relied on.' },
      NUMBERED_PARAGRAPHS(3, 'minor', 'Paragraphs are numbered (min 3)'),
    ],
  },

  business_report: {
    key: 'business_report',
    label: CATEGORY_LABELS.business_report,
    version: QC_PROFILE_VERSION,
    passingScore: DEFAULT_PASSING_SCORE,
    checks: [
      HTML_ONLY,
      NO_FENCE,
      NO_FILLER,
      PLACEHOLDERS,
      { id: 'report_title', label: 'Report title', severity: 'critical', kind: 'present', pattern: /\b(report|analysis|review|assessment|memorandum|brief)\b/i, message: 'Give the report a title.' },
      { id: 'summary', label: 'Executive summary / key findings', severity: 'critical', kind: 'present', pattern: /\b(executive summary|summary|overview|key findings)\b/i, message: 'Add an executive summary or overview.' },
      { id: 'findings', label: 'Findings / results section', severity: 'critical', kind: 'present', pattern: /\b(findings?|results?|observations?|data|analysis)\b/i, message: 'Include the findings or results.' },
      { id: 'recommendations', label: 'Recommendations', severity: 'critical', kind: 'present', pattern: /\brecommend\w*/i, message: 'Include recommendations.' },
      { id: 'numbered_recommendations', label: 'Recommendations are numbered (min 2)', severity: 'major', kind: 'min_count', pattern: /(?:^|\n|>|<li[^>]*>)\s*\d{1,3}[\.\)]\s+\S/g, min: 2, message: 'Number the recommendations so the user can act on them directly.' },
      DATE_PRESENT,
      { id: 'next_steps', label: 'Next steps / action items', severity: 'minor', kind: 'present', pattern: /\b(next steps?|action items?|implementation|timeline|follow[- ]up)\b/i, message: 'Add next steps or an implementation timeline.' },
    ],
  },

  court_process: {
    key: 'court_process',
    label: CATEGORY_LABELS.court_process,
    version: QC_PROFILE_VERSION,
    passingScore: DEFAULT_PASSING_SCORE,
    checks: [
      HTML_ONLY,
      NO_FENCE,
      NO_FILLER,
      PLACEHOLDERS,
      NO_GUARANTEE,
      DATE_PRESENT,
      SIGNATURE_BLOCK,
      // ── Letter / notice sub-type (solicitor's letter, notice to quit, demand) ──
      { id: 'notice_take_notice', label: 'Notice language ("TAKE NOTICE")', severity: 'critical', kind: 'present', pattern: /\btake notice\b/i, appliesTo: ['notice'], message: 'Add the "TAKE NOTICE" operative paragraph.' },
      { id: 'notice_recipient', label: 'Recipient block (To: … Of: …)', severity: 'major', kind: 'present', pattern: /\bto:\s*\[?[A-Za-z]/i, appliesTo: ['notice'], message: 'Add the recipient block (To: / Of:).' },
      { id: 'notice_capacity', label: 'Capacity recital ("We act as Solicitors for …")', severity: 'critical', kind: 'present', pattern: /\bwe act (as )?(solicitors?|counsel|property managers?|agents?|attorneys?)\b[\s\S]{0,60}\b(for|to|on behalf of)\b/i, appliesTo: ['notice'], message: 'Add the capacity recital ("We act as Solicitors to [CLIENT] …").' },
      { id: 'notice_closing', label: 'Formal closing ("Yours faithfully")', severity: 'major', kind: 'present', pattern: /\byours faithfully\b|\byours sincerely\b/i, appliesTo: ['notice'], message: 'Close with "Yours faithfully" and the signature block.' },
      // ── Court filing sub-types (motion, pleading, originating process) ──
      { id: 'filing_court_caption', label: 'Court caption (IN THE … COURT)', severity: 'critical', kind: 'present', pattern: /\bin the\b[^.\n]{0,120}\b(court|tribunal)\b/i, appliesTo: ['motion', 'pleading', 'originating_process'], message: 'Add the court caption from the jurisdictional context.' },
      { id: 'filing_parties', label: 'Parties designated (Claimant/Defendant/Applicant/Respondent)', severity: 'critical', kind: 'present', pattern: /\b(claimant|defendant|applicant|respondent|plaintiff|prosecution|complainant|appellant)\b/i, appliesTo: ['motion', 'pleading', 'originating_process'], message: 'Designate the parties.' },
      { id: 'filing_title', label: 'Process title (Notice of Motion / Statement of Claim / Originating Summons …)', severity: 'critical', kind: 'present', pattern: /\b(notice of motion|motion (on notice|ex parte)|statement of (claim|defence|defense|reply)|originating (summons|process|application|motion)|writ of summons|written address|brief of argument)\b/i, appliesTo: ['motion', 'pleading', 'originating_process'], message: 'Title the process correctly.' },
      { id: 'filing_suit_number', label: 'Suit number or placeholder', severity: 'major', kind: 'present', pattern: /\bsuit no|\[suit|charge no|\bappeal no|\bcase no/i, appliesTo: ['motion', 'pleading', 'originating_process'], message: 'Add the suit number or a [SUIT NO: …] placeholder.' },
      { id: 'filing_relief_grounds', label: 'Relief sought / grounds', severity: 'critical', kind: 'present', pattern: /\b(relief|grounds?|seeking|prays?|orders?)\b/i, appliesTo: ['motion', 'pleading', 'originating_process'], message: 'State the relief sought or the grounds of the application.' },
      { id: 'filing_counsel_block', label: 'Counsel block ("_____ (Counsel) for [party]", name, address, phone)', severity: 'major', kind: 'present', pattern: /\bfor:\s*\[|\bcounsel\b|\bsolicitor\b/i, appliesTo: ['motion', 'pleading', 'originating_process'], message: 'Add counsel\u2019s signature block with name, firm, address and phone.' },
    ],
  },
};

export function getQcProfile(category: DocumentCategory): QcProfile {
  return QC_PROFILES[category];
}

export function isDocumentCategory(value: string): value is DocumentCategory {
  return (DOCUMENT_CATEGORIES as readonly string[]).includes(value);
}
