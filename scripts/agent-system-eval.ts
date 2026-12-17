/**
 * agent-system-eval.ts — QC regression runner (test environment).
 *
 * Run: node --experimental-strip-types scripts/agent-system-eval.ts
 *
 * Runs golden ("good") and deliberately defective ("bad") sample drafts for
 * every document category through the deterministic QC profiles and prints a
 * scorecard. Exit code 1 if a golden draft fails or a defective draft passes —
 * this is the baseline the continuous-improvement loop re-runs after any QC
 * profile or protocol change (the same fixtures belong in a class-F
 * "Evaluation & Testing" folder in production).
 */

import { DOCUMENT_CATEGORIES, CATEGORY_LABELS } from '../src/agent-system/qcProfiles.ts';
import { evaluateDraft, failedFindings } from '../src/agent-system/qualityReview.ts';

const good: Record<string, { html: string; subType?: string }> = {
  affidavit: {
    html: `<p style="text-align:center"><strong>IN THE HIGH COURT OF LAGOS STATE</strong></p><p style="text-align:center">IN THE IKEJA JUDICIAL DIVISION</p><p style="text-align:center">HOLDEN AT IKEJA</p><p style="text-align:center"><strong>AFFIDAVIT OF SERVICE</strong></p><p>I, [DEPONENT FULL NAME], Male, Christian, Litigation Clerk, Nigerian Citizen of [DEPONENT ADDRESS], do hereby make oath and state as follows:</p><p>1. That I am the Litigation Clerk in the firm of [FIRM NAME] and by virtue of my office I am conversant with the facts of this case.</p><p>2. That on [DATE] at [TIME] I served the Claimant's processes on the Defendant at [ADDRESS].</p><p>3. That I depose to the truth of the foregoing.</p><p>SWORN TO at the High Court Registry, Ikeja this [DATE]</p><p style="text-align:center"><strong>BEFORE ME,</strong></p><p style="text-align:center">_______________________________</p><p style="text-align:center"><strong>COMMISSIONER FOR OATHS</strong></p>`,
  },
  contract: {
    html: `<p><strong>TENANCY AGREEMENT</strong></p><p>THIS AGREEMENT is made this [DATE] BETWEEN [LANDLORD FULL NAME AND ADDRESS] (hereinafter "the Landlord") AND [TENANT FULL NAME AND ADDRESS] (hereinafter "the Tenant").</p><p>WHEREAS the Landlord owns the property at [PROPERTY ADDRESS].</p><p>1. The Landlord lets the Property to the Tenant for [TERM].</p><p>2. The Tenant shall pay rent of [RENT AMOUNT] per annum.</p><p>3. This Agreement is governed by the laws of the Federal Republic of Nigeria.</p><p>4. Disputes shall be resolved by arbitration in Lagos.</p><p>IN WITNESS WHEREOF the parties have executed this Agreement.</p><p>_____________________</p><p>LANDLORD</p><p>In the presence of:</p><p>_____________________</p><p>Witness</p><p>_____________________</p><p>TENANT</p>`,
  },
  written_address: {
    html: `<p>IN THE SUPREME COURT OF NIGERIA</p><p>SUIT NO: SC/____/2025</p><p>CLAIMANT'S WRITTEN ADDRESS</p><p>May it please the Court, we submit as follows.</p><p>ISSUES FOR DETERMINATION</p><p>1. Whether the Court of Appeal was right in law.</p><p>ARGUMENT</p><p>2. The decision in Adeyemi v. State (2021) and section 9 of the Act govern the question.</p><p>CONCLUSION</p><p>3. Wherefore we urge the Court to allow the appeal.</p><p>Respectfully submitted, _____ (Counsel) for the Claimant</p>`,
  },
  legal_opinion: {
    html: `<p>LEGAL OPINION</p><p>Date: [DATE]</p><p>1. INSTRUCTIONS AND BACKGROUND: The client asked whether the tenancy agreement is enforceable.</p><p>2. ISSUES: Whether the notice provision is valid.</p><p>3. THE LAW AND ANALYSIS: Section 13 Lagos Tenancy Law 2011 and Okafor v. Akin (2019) govern the question. The provision is valid.</p><p>4. CONCLUSION: We advise that the agreement is enforceable.</p><p>5. ASSUMPTIONS AND QUALIFICATIONS: This opinion is based on the facts provided and is subject to verification of the original documents.</p>`,
  },
  business_report: {
    html: `<p>PORTFOLIO PERFORMANCE REPORT</p><p>Date: [DATE]</p><p>EXECUTIVE SUMMARY</p><p>Occupancy rose to 92% in the quarter.</p><p>FINDINGS</p><p>Arrears fell by 18% after automated reminders.</p><p>RECOMMENDATIONS</p><p>1. Introduce quarterly rent reviews.</p><p>2. Expand the reminder automation to service charges.</p><p>NEXT STEPS</p><p>Implement by Q2.</p>`,
  },
  court_process: {
    subType: 'notice',
    html: `<p style="text-align:right"><strong>[DATE]</strong></p><p>To: [TENANT FULL NAME]</p><p>Of: [PROPERTY ADDRESS]</p><p>Dear Sir/Madam,</p><p style="text-align:center"><strong>NOTICE TO QUIT</strong></p><p>We act as Solicitors to [LANDLORD FULL NAME] of [LANDLORD ADDRESS] on whose instruction and behalf we write.</p><p>TAKE NOTICE that you are required to give up possession within six months.</p><p>Yours faithfully,</p><p>_____________________</p><p>[LAWYER NAME]</p><p>(Solicitor) for [LAW FIRM NAME]</p>`,
  },
};

const bad: Record<string, string> = {
  affidavit: '```\nHere is the affidavit.\nI, [NAME], make oath on [DAY] [MONTH] [YEAR].\nI guarantee you will win.\n```',
  contract: '<p>Agreement between us. Signed.</p>',
  written_address: '<p>We address the court.</p>',
  legal_opinion: '<p>You will definitely win. Opinion.</p>',
  business_report: '<p>Report done.</p>',
  court_process: '<p>Notice. Do it now.</p>',
};

let failures = 0;
const rows: string[] = [];
rows.push('category           golden  defective  golden-failures');
for (const category of DOCUMENT_CATEGORIES) {
  const g = good[category];
  const golden = evaluateDraft(g.html, category, g.subType);
  const defective = evaluateDraft(bad[category], category, g.subType);
  const ok = golden.passed && !defective.passed;
  if (!ok) failures += 1;
  const gf = failedFindings(golden).map((f) => f.checkId).join(',') || '-';
  rows.push(`${category.padEnd(18)}${String(golden.score).padEnd(8)}${String(defective.score).padEnd(11)}${gf}${ok ? '' : '  ✗'}`);
}
console.log('=== AGENT SYSTEM QC REGRESSION RUNNER ===');
console.log(`Profiles: ${DOCUMENT_CATEGORIES.map((c) => `${CATEGORY_LABELS[c]} (${c})`).join(' | ')}`);
console.log(rows.join('\n'));
if (failures) {
  console.error(`QC regression FAILED: ${failures} category baseline(s) broken`);
  process.exit(1);
}
console.log('QC regression passed: every golden draft passes, every defective draft fails');
