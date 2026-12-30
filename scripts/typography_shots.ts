/**
 * typography_shots.ts — Phase 0 D2 / acceptance A3: render one document of
 * each type at the OLD uniform typography and at the NEW role typography,
 * then screenshot both for a visual before/after.
 *
 * Run: npx tsx scripts/typography_shots.ts
 * Output: download/draftpro-typography/<type>-before.png / -after.png
 */
import pw from '/home/z/.npm-global/lib/node_modules/playwright/index.js';
const { chromium } = pw as any;
import { mkdirSync, writeFileSync } from 'node:fs';
import { astToHtml } from '../src/legal/drafting/astToHtml';
import type { Block, DocumentAST } from '../src/legal/drafting/types';
import type { DocumentProfileId } from '../src/components/documents/draftpro/documentProfiles';

const OUT = '/home/z/my-project/download/draftpro-typography';
mkdirSync(OUT, { recursive: true });

const lit = (text: string) => ({ kind: 'literal' as const, text });
const pros = (key: string, text: string) => ({ kind: 'prose' as const, key, text, status: 'generated' as const });

const CAPTION: Block[] = [
  { t: 'courtHeading', lines: ['IN THE HIGH COURT OF LAGOS STATE', 'IN THE LAGOS JUDICIAL DIVISION', 'HOLDEN AT LAGOS'] },
  { t: 'caseNumber', label: 'SUIT NO', value: lit('SUIT NO: LD/1234/2025') },
  { t: 'partiesBlock', connectors: 'BETWEEN', parties: [
    { name: 'MERIDIAN AGRO PROCESSING LTD.', capacity: 'CLAIMANT' },
    { name: 'SAVANNAH HAULAGE LTD.', capacity: 'DEFENDANT' },
  ] },
];

const WRIT: DocumentAST = {
  id: 'writ', documentType: 'writ_of_summons' as any,
  blocks: [
    ...CAPTION,
    { t: 'processTitle', text: 'WRIT OF SUMMONS' },
    { t: 'clause', text: lit('LET the Defendant, within 30 days after service of this writ on him, inclusive of the day of service, cause an appearance to be entered for him to this action which is brought for the relief claimed in the statement of claim.') },
    { t: 'clause', text: lit('TAKE NOTICE that if you fail to enter an appearance, judgment may be given in your absence.') },
    { t: 'dateLine', value: lit('DATED at Lagos this 1 day of January, 2026') },
    { t: 'frankingBlock', party: 'Claimant', counsel: lit('Seun Badejo, Esq.'), firm: lit('Badejo & Associates'), address: lit('14B A.J. Marinho Drive, Lagos'), email: lit('chambers@badejo.ng'), phone: lit('+234 803 000 0000') },
    { t: 'serviceBlock', recipients: [lit('Savannah Haulage Ltd. — Defendant')] },
  ],
};

const SOC: DocumentAST = {
  id: 'soc', documentType: 'statement_of_claim' as any,
  blocks: [
    ...CAPTION,
    { t: 'processTitle', text: 'STATEMENT OF CLAIM' },
    { t: 'numbered', style: 'arabic', items: [
      pros('facts', 'The Claimant is a company incorporated in Nigeria and carries on the business of agro-processing.'),
      pros('contract', 'By a contract dated 3 March 2025, the Defendant agreed to haul 400 tonnes of maize from Lagos to Kano.'),
      pros('breach', 'The Defendant collected the goods but failed to deliver them.'),
    ] },
    { t: 'clause', text: lit('WHEREOF the Claimant claims:') },
    { t: 'numbered', style: 'arabic', items: [
      lit('The sum of ₦42,000,000.00 being the cost of the lost goods.'),
      lit('Interest at 21% per annum from 3 March 2025 until judgment.'),
    ] },
    { t: 'dateLine', value: lit('DATED at Lagos this 1 day of January, 2026') },
    { t: 'frankingBlock', party: 'Claimant', counsel: lit('Seun Badejo, Esq.'), firm: lit('Badejo & Associates'), address: lit('14B A.J. Marinho Drive, Lagos'), email: lit('chambers@badejo.ng'), phone: lit('+234 803 000 0000') },
    { t: 'serviceBlock', recipients: [lit('Savannah Haulage Ltd. — Defendant')] },
  ],
};

const AFFIDAVIT: DocumentAST = {
  id: 'affidavit', documentType: 'affidavit' as any,
  blocks: [
    { t: 'courtHeading', lines: ['IN THE HIGH COURT OF LAGOS STATE', 'IN THE LAGOS JUDICIAL DIVISION', 'HOLDEN AT LAGOS'] },
    { t: 'caseNumber', label: 'SUIT NO', value: lit('SUIT NO: LD/1234/2025') },
    { t: 'partiesBlock', connectors: 'BETWEEN', parties: [
      { name: 'MERIDIAN AGRO PROCESSING LTD.', capacity: 'CLAIMANT' },
      { name: 'SAVANNAH HAULAGE LTD.', capacity: 'DEFENDANT' },
    ] },
    { t: 'processTitle', text: 'AFFIDAVIT' },
    { t: 'clause', text: pros('deponent', 'I, Adaeze Okonkwo, adult, Nigerian, of 14B Marina Road, Lagos, make oath and state as follows:') },
    { t: 'numbered', style: 'arabic', items: [
      lit('That I am the operations manager of the Claimant.'),
      lit('That the Defendant collected 400 tonnes of maize from the Claimant on 3 March 2025.'),
      lit('That the Defendant has failed to deliver the goods or account for them.'),
    ] },
    { t: 'jurat', place: lit('Lagos'), commissioner: true },
  ],
};

const ADDRESS: DocumentAST = {
  id: 'address', documentType: 'written_address' as any,
  blocks: [
    ...CAPTION,
    { t: 'processTitle', text: 'WRITTEN ADDRESS' },
    { t: 'section', number: '1.0', heading: 'INTRODUCTION', children: [
      { t: 'clause', text: pros('intro', 'This address is filed in support of the Claimant\'s case. It addresses the sole issue for determination.') },
    ] },
    { t: 'section', number: '2.0', heading: 'ISSUES FOR DETERMINATION', children: [
      { t: 'numbered', style: 'arabic', items: [
        lit('Whether the Defendant breached the contract of haulage.'),
        lit('Whether the Claimant is entitled to the reliefs claimed.'),
      ] },
    ] },
    { t: 'section', number: '3.0', heading: 'ARGUMENT', children: [
      { t: 'clause', text: pros('arg', 'The contract required the Defendant to deliver the maize to Kano. The Defendant collected the goods and never delivered them. A party who fails to deliver bears the cost of cover.') },
    ] },
    { t: 'section', number: '4.0', heading: 'CONCLUSION', children: [
      { t: 'clause', text: lit('The Claimant urges the Court to grant the reliefs claimed.') },
    ] },
    { t: 'signature', label: 'Yours faithfully,', name: lit('Seun Badejo, Esq. — Counsel for the Claimant') },
  ],
};

const TENANCY: DocumentAST = {
  id: 'tenancy', documentType: 'tenancy_agreement' as any,
  blocks: [
    { t: 'processTitle', text: 'TENANCY AGREEMENT' },
    { t: 'clause', text: lit('THIS AGREEMENT is made on 1 January 2026 between Meridian Agro Processing Ltd. (the Landlord) and Savannah Haulage Ltd. (the Tenant).') },
    { t: 'section', number: '1.0', heading: 'DEMISE', children: [
      { t: 'clause', text: lit('The Landlord lets to the Tenant the premises known as 14B Marina Road, Lagos.') },
      { t: 'numbered', style: 'arabic', items: [
        lit('(a) The Tenant shall pay rent of ₦8,000,000 per annum.'),
        lit('(b) The Tenant shall keep the premises in good repair.'),
      ] },
    ] },
    { t: 'section', number: '2.0', heading: 'TERM', children: [
      { t: 'clause', text: lit('The term is two years commencing on 1 January 2026.') },
    ] },
    { t: 'signature', label: 'SIGNED by the parties:', name: lit('________________________') },
  ],
};

const LETTER: DocumentAST = {
  id: 'letter', documentType: 'demand_letter' as any,
  blocks: [
    { t: 'letterhead', firm: lit('BADEJO & ASSOCIATES — SOLICITORS') },
    { t: 'recipient', lines: [lit('Savannah Haulage Ltd.'), lit('12 Apapa Road, Lagos')] },
    { t: 'dateLine', value: lit('1 January 2026') },
    { t: 'subjectLine', text: lit('RE: DEMAND FOR DELIVERY OF GOODS') },
    { t: 'clause', text: pros('body', 'We act as Solicitors to Meridian Agro Processing Ltd. Take notice that unless the 400 tonnes of maize collected on 3 March 2025 are delivered within 14 days, our client shall commence proceedings.') },
    { t: 'signature', label: 'Yours faithfully,', name: lit('Seun Badejo, Esq.') },
  ],
};

const DOCS: Array<{ id: string; label: string; ast: DocumentAST; profile: DocumentProfileId }> = [
  { id: 'writ', label: 'Writ of Summons', ast: WRIT, profile: 'court_process' },
  { id: 'soc', label: 'Statement of Claim', ast: SOC, profile: 'court_process' },
  { id: 'affidavit', label: 'Affidavit', ast: AFFIDAVIT, profile: 'affidavit' },
  { id: 'address', label: 'Written Address', ast: ADDRESS, profile: 'written_address' },
  { id: 'tenancy', label: 'Tenancy Agreement', ast: TENANCY, profile: 'contract' },
  { id: 'letter', label: 'Demand Letter', ast: LETTER, profile: 'formal_letter' },
];

/** Simulate the OLD uniform typography: strip every role declaration and
 *  apply one line height to every block. */
function uniformBefore(html: string): string {
  // Keep structural declarations (display:flex, gap, borders) and replace
  // only the spacing/typography the role engine now owns, so the "before"
  // page is the same document at the old uniform metrics — not a broken one.
  const uniform = (style: string, heading = false): string => {
    const kept = style
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean)
      .filter((s) => !/^(line-height|margin|margin-top|margin-bottom|margin-left|text-indent|break-after|break-inside|font-weight|text-transform|text-decoration|font-size)\s*:/i.test(s));
    const base = heading
      ? ['line-height:1.5', 'margin:12pt 0 6pt', 'font-weight:700']
      : ['line-height:1.5', 'margin:0 0 8pt', 'text-align:justify'];
    return [...kept, ...base].join(';');
  };
  return html.replace(/<(p|div|blockquote|h[1-6])([^>]*)>/gi, (_m, tag: string, attrs: string) => {
    const styleMatch = /style="([^"]*)"/i.exec(attrs);
    const style = uniform(styleMatch ? styleMatch[1] : '', /^h[1-6]$/i.test(tag));
    const attrsNoStyle = attrs.replace(/\sstyle="[^"]*"/i, '');
    return `<${tag}${attrsNoStyle} style="${style}">`;
  });
}

const PAGE_CSS = `
  * { box-sizing: border-box; }
  body { margin: 0; background: #e5e7eb; font-family: 'Times New Roman', serif; font-size: 12pt; color: #1a1a1a; }
  .page-sheet { width: 210mm; min-height: 297mm; padding: 25mm; background: #fff; margin: 0 auto; }
  .page-sheet p { margin: 0 0 8pt; }
  .page-sheet h3 { margin: 12pt 0 6pt; }
  .page-sheet ol { margin: 0 0 8pt; padding-left: 20pt; }
  .page-sheet li { margin-bottom: 4pt; }
`;

function page(title: string, body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>${PAGE_CSS}</style></head>
<body><div class="page-sheet">${body}</div></body></html>`;
}

const browser = await chromium.launch({ headless: true });
const pageHandle = await browser.newPage({ viewport: { width: 900, height: 1400 }, deviceScaleFactor: 1 });

for (const doc of DOCS) {
  const after = astToHtml(doc.ast, { profile: doc.profile });
  const before = uniformBefore(after);
  for (const [kind, body] of [['before', before], ['after', after]] as const) {
    const file = `/tmp/typography-${doc.id}-${kind}.html`;
    writeFileSync(file, page(`${doc.label} — ${kind}`, body));
    await pageHandle.goto(`file://${file}`, { waitUntil: 'load' });
    await pageHandle.screenshot({ path: `${OUT}/${doc.id}-${kind}.png`, fullPage: true });
    console.log('shot', doc.id, kind);
  }
}
await browser.close();
console.log('done ->', OUT);
