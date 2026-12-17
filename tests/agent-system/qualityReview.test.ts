import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOCUMENT_CATEGORIES, getQcProfile } from '../../src/agent-system/qcProfiles.ts';
import { evaluateDraft, failedFindings, inspectPlaceholders, stripToText } from '../../src/agent-system/qualityReview.ts';

const GOOD_AFFIDAVIT = `
<p style="text-align: center;"><strong>IN THE HIGH COURT OF LAGOS STATE</strong></p>
<p style="text-align: center;">IN THE IKEJA JUDICIAL DIVISION</p>
<p style="text-align: center;">HOLDEN AT IKEJA</p>
<p style="text-align: center;"><strong>AFFIDAVIT OF SERVICE</strong></p>
<p>I, [DEPONENT FULL NAME], Male, Christian, Litigation Clerk, Nigerian Citizen of [DEPONENT ADDRESS], do hereby make oath and state as follows:</p>
<p>1. That I am the Litigation Clerk in the firm of [FIRM NAME] and by virtue of my office I am conversant with the facts of this case.</p>
<p>2. That I was informed by [LAWYER NAME] on [DATE] at [TIME] and I verily believe same to be true that:</p>
<p>&nbsp;&nbsp;&nbsp;(a) the Claimant instituted this action on [DATE].</p>
<p>3. That I personally served the Claimant's processes on the Defendant on [DATE] at [ADDRESS].</p>
<p>SWORN TO at the High Court Registry, Ikeja</p>
<p>this [DATE]</p>
<p style="text-align: center;"><strong>BEFORE ME,</strong></p>
<p style="text-align: center;">_______________________________</p>
<p style="text-align: center;"><strong>COMMISSIONER FOR OATHS</strong></p>
`;

test('all six document categories have a profile with a version and passing score', () => {
  assert.equal(DOCUMENT_CATEGORIES.length, 6);
  for (const category of DOCUMENT_CATEGORIES) {
    const profile = getQcProfile(category);
    assert.equal(profile.key, category);
    assert.ok(profile.version.length > 0);
    assert.ok(profile.passingScore > 0 && profile.passingScore <= 100);
    assert.ok(profile.checks.length >= 5);
    const ids = profile.checks.map((c) => c.id);
    assert.equal(new Set(ids).size, ids.length, `${category} check ids are unique`);
  }
});

test('a complete affidavit passes with a high score and no critical failures', () => {
  const evaluation = evaluateDraft(GOOD_AFFIDAVIT, 'affidavit');
  assert.equal(evaluation.failedCritical, 0);
  assert.equal(evaluation.passed, true);
  assert.ok(evaluation.score >= 90, `score was ${evaluation.score}`);
  assert.equal(evaluation.profileVersion, 'qc-v1');
});

test('an affidavit missing the jurat and Commissioner for Oaths fails critically', () => {
  const broken = GOOD_AFFIDAVIT.replace(/<p>SWORN TO[^<]*<\/p>\s*<p>this \[DATE\]<\/p>/, '').replace(/COMMISSIONER FOR OATHS/g, '');
  const evaluation = evaluateDraft(broken, 'affidavit');
  assert.equal(evaluation.passed, false);
  assert.ok(evaluation.failedCritical >= 2);
  const failed = failedFindings(evaluation).map((f) => f.checkId);
  assert.ok(failed.includes('jurat'));
  assert.ok(failed.includes('commissioner_for_oaths'));
  assert.equal(failedFindings(evaluation)[0].severity, 'critical');
});

test('markdown fences, filler and split dates are caught', () => {
  const draft = '```\n<p>Here is the draft you asked for.</p>\n<p>I, [NAME], make oath on [DAY] of [MONTH] [YEAR].</p>\n```';
  const evaluation = evaluateDraft(draft, 'affidavit');
  const failed = new Set(failedFindings(evaluation).map((f) => f.checkId));
  assert.ok(failed.has('no_markdown_fence'));
  assert.ok(failed.has('no_conversational_filler'));
  assert.ok(failed.has('placeholders_actionable'));
});

test('guaranteed outcomes are rejected in every category (RPC)', () => {
  const evaluation = evaluateDraft('<p>I guarantee you will win this case.</p>', 'legal_opinion');
  assert.ok(failedFindings(evaluation).some((f) => f.checkId === 'no_guaranteed_outcome'));
});

test('contract profile requires parties, numbered clauses, governing law and execution', () => {
  const draft = `
<p><strong>TENANCY AGREEMENT</strong></p>
<p>THIS AGREEMENT is made this [DATE] BETWEEN [LANDLORD FULL NAME AND ADDRESS] (hereinafter "the Landlord") AND [TENANT FULL NAME AND ADDRESS] (hereinafter "the Tenant").</p>
<p>WHEREAS the Landlord is the owner of the property known as [PROPERTY ADDRESS].</p>
<p>1. The Landlord lets the Property to the Tenant for a term of [TERM].</p>
<p>2. The Tenant shall pay rent of [RENT AMOUNT] per annum.</p>
<p>3. This Agreement shall be governed by the laws of the Federal Republic of Nigeria.</p>
<p>4. Disputes shall be referred to arbitration in Lagos.</p>
<p>IN WITNESS WHEREOF the parties have executed this Agreement.</p>
<p>_____________________</p>
<p>LANDLORD</p>
<p>In the presence of:</p>
<p>_____________________</p>
<p>Witness</p>
<p>_____________________</p>
<p>TENANT</p>
`;
  const evaluation = evaluateDraft(draft, 'contract');
  assert.equal(evaluation.failedCritical, 0, failedFindings(evaluation).map((f) => f.label).join('; '));
  assert.equal(evaluation.passed, true);
});

test('court process sub-types apply only the relevant checks', () => {
  const notice = `
<p style="text-align: right;"><strong>[DATE]</strong></p>
<p>To: [TENANT FULL NAME]</p>
<p>Of: [PROPERTY ADDRESS]</p>
<p>Dear Sir/Madam,</p>
<p style="text-align: center;"><strong>NOTICE TO QUIT</strong></p>
<p>We act as Solicitors to [LANDLORD FULL NAME] of [LANDLORD ADDRESS] on whose instruction and behalf we write.</p>
<p>TAKE NOTICE that you are required to give up possession within six months.</p>
<p>Yours faithfully,</p>
<p>_____________________</p>
<p>[LAWYER NAME]</p>
<p>(Solicitor) for [LAW FIRM NAME]</p>
`;
  const evaluation = evaluateDraft(notice, 'court_process', 'notice');
  assert.equal(evaluation.failedCritical, 0, failedFindings(evaluation).map((f) => f.label).join('; '));
  assert.equal(evaluation.passed, true);
  assert.ok(evaluation.findings.some((f) => f.checkId === 'filing_court_caption' && f.status === 'skipped'));

  const filingEvaluation = evaluateDraft(notice, 'court_process', 'motion');
  assert.equal(filingEvaluation.passed, false);
  assert.ok(failedFindings(filingEvaluation).some((f) => f.checkId === 'filing_court_caption'));
});

test('written address and legal opinion profiles check their essential sections', () => {
  const address = `
<p>IN THE SUPREME COURT OF NIGERIA</p>
<p>CLAIMANT'S WRITTEN ADDRESS</p>
<p>May it please the Court, we submit as follows.</p>
<p>ISSUES FOR DETERMINATION</p>
<p>1. Whether the Court of Appeal was right in law.</p>
<p>ARGUMENT</p>
<p>2. The learned Justices in Adeyemi v. State (2021) held that section 9 of the Act applies.</p>
<p>CONCLUSION</p>
<p>3. Wherefore we urge the Court to allow the appeal.</p>
<p>Respectfully submitted, _____ (Counsel) for the Claimant</p>
`;
  const addressEval = evaluateDraft(address, 'written_address');
  assert.equal(addressEval.failedCritical, 0, failedFindings(addressEval).map((f) => f.label).join('; '));

  const opinion = `
<p>LEGAL OPINION</p>
<p>Date: [DATE]</p>
<p>1. INSTRUCTIONS AND BACKGROUND: The client instructed us on the enforceability of the tenancy agreement.</p>
<p>2. ISSUES: Whether the notice provision is valid.</p>
<p>3. THE LAW AND ANALYSIS: Section 13 Lagos Tenancy Law 2011 and the decision in Okafor v. Akin (2019) govern the question. The provision is valid.</p>
<p>4. CONCLUSION: We advise that the agreement is enforceable.</p>
<p>5. ASSUMPTIONS AND QUALIFICATIONS: This opinion is based on the facts provided and is subject to verification of the original documents.</p>
`;
  const opinionEval = evaluateDraft(opinion, 'legal_opinion');
  assert.equal(opinionEval.failedCritical, 0, failedFindings(opinionEval).map((f) => f.label).join('; '));
});

test('business report profile requires summary, findings and numbered recommendations', () => {
  const report = `
<p>PORTFOLIO PERFORMANCE REPORT</p>
<p>Date: [DATE]</p>
<p>EXECUTIVE SUMMARY</p>
<p>Occupancy rose to 92% in the quarter.</p>
<p>FINDINGS</p>
<p>Arrears fell by 18% after automated reminders.</p>
<p>RECOMMENDATIONS</p>
<p>1. Introduce quarterly rent reviews.</p>
<p>2. Expand the reminder automation to service charges.</p>
<p>NEXT STEPS</p>
<p>Implement by Q2.</p>
`;
  const evaluation = evaluateDraft(report, 'business_report');
  assert.equal(evaluation.failedCritical, 0, failedFindings(evaluation).map((f) => f.label).join('; '));
  assert.equal(evaluation.passed, true);
});

test('scoring is deterministic and a failed critical check forces failure even with a high score', () => {
  const a = evaluateDraft(GOOD_AFFIDAVIT, 'affidavit');
  const b = evaluateDraft(GOOD_AFFIDAVIT, 'affidavit');
  assert.deepEqual(a, b);

  // Almost perfect affidavit but the court caption is missing → one critical failure.
  const noCaption = GOOD_AFFIDAVIT.replace(/IN THE HIGH COURT OF LAGOS STATE/, 'HIGH COURT OF LAGOS STATE');
  const evaluation = evaluateDraft(noCaption, 'affidavit');
  assert.ok(evaluation.score >= 70);
  assert.equal(evaluation.passed, false);
});

test('placeholder inspection flags vague and split-date placeholders only', () => {
  const report = inspectPlaceholders('<p>[DATE] [TENANT\u2019S FULL NAME] [X] [name] [DAY] [MONTH]</p>');
  assert.equal(report.total, 6);
  assert.deepEqual(report.nonActionable, ['[X]', '[name]']);
  assert.equal(report.splitDate, true);
  assert.deepEqual(inspectPlaceholders('<p>[SUIT NO: FHC/LH/____/2025]</p>').nonActionable, []);
});

test('HTML is stripped to text for structure-independent checks', () => {
  const text = stripToText('<p>IN THE <strong>HIGH COURT</strong></p>\n<p>Sworn&nbsp;to &amp; filed</p>');
  assert.equal(text, 'IN THE HIGH COURT\n\nSworn to & filed');
});
