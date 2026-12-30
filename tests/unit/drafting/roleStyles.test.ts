/**
 * roleStyles.test.ts — the deterministic free-form classifier.
 *
 * The AST path tags roles explicitly; the model's free-form HTML does not.
 * `applyRoleStyles` must recover the role from the document's structure —
 * caption lines at the top, BETWEEN/AND, the process title, numbered
 * paragraphs, (a)/(i) subparagraphs, block quotes, the jurat, the signature
 * region — and stamp the role style. It must also be idempotent and must
 * preserve a manual alignment.
 */
import { describe, it, expect } from 'vitest';
import { applyRoleStyles, blockRole } from '../../../src/legal/drafting/roleStyles';
import { finalizeDraftHtml } from '../../../src/utils/draftHtml';

const WRIT = `
<p style="text-align: center;"><strong>IN THE HIGH COURT OF LAGOS STATE</strong></p>
<p style="text-align: center;"><strong>IN THE LAGOS JUDICIAL DIVISION</strong></p>
<p style="text-align: center;"><strong>HOLDEN AT LAGOS</strong></p>
<p style="text-align: right;">SUIT NO: LD/1234/2025</p>
<p style="text-align: center;">BETWEEN</p>
<p>Meridian Agro Processing Ltd.</p>
<p style="text-align: center;">AND</p>
<p>Savannah Haulage Ltd.</p>
<p style="text-align: center;"><strong><u>STATEMENT OF CLAIM</u></strong></p>
<p>1. The Claimant is a company incorporated in Nigeria.</p>
<p>2. The Defendant is a haulage company.</p>
<p>(a) The Defendant contracted to deliver the goods.</p>
<p>(b) The Defendant failed to deliver.</p>
<blockquote>“A party who fails to deliver bears the cost of cover.”</blockquote>
<p>WHEREOF the Claimant claims:</p>
<p style="text-align: right;">DATED at Lagos this 1 day of January, 2026</p>
<p style="text-align: right;">________________________</p>
<p style="text-align: right;">(Counsel) for the Claimant</p>
<p>FOR SERVICE ON:</p>
<p>Savannah Haulage Ltd.</p>
`;

const AFFIDAVIT = `
<p style="text-align: center;"><strong>IN THE HIGH COURT OF LAGOS STATE</strong></p>
<p style="text-align: center;"><strong>IN THE LAGOS JUDICIAL DIVISION</strong></p>
<p style="text-align: right;">SUIT NO: LD/1234/2025</p>
<p style="text-align: center;">BETWEEN</p>
<p>Meridian Agro Processing Ltd.</p>
<p>AND</p>
<p>Savannah Haulage Ltd.</p>
<p style="text-align: center;"><strong><u>AFFIDAVIT</u></strong></p>
<p>I, Adaeze Okonkwo, adult, Nigerian, of 14B Marina Road, Lagos, make oath and state as follows:</p>
<p>1. That I am the Claimant's operations manager.</p>
<p>2. That the Defendant collected the goods on 3 March 2025.</p>
<p>SWORN TO at Lagos this 1 day of January, 2026</p>
<p style="text-align: center;">BEFORE ME</p>
<p style="text-align: center;">________________________</p>
<p style="text-align: center;"><strong>COMMISSIONER FOR OATHS</strong></p>
`;

const LETTER = `
<p>Meridian Agro Processing Ltd.</p>
<p>14B Marina Road, Lagos</p>
<p>1 January 2026</p>
<p>Dear Sir,</p>
<p><strong><u>RE: DEMAND FOR DELIVERY OF GOODS</u></strong></p>
<p>We act as Solicitors to Meridian Agro Processing Ltd.</p>
<p>Take notice that unless the goods are delivered within 14 days, our client shall commence proceedings.</p>
<p>Yours faithfully,</p>
<p>________________________</p>
<p>Seun Badejo, Esq.</p>
`;

function rolesOf(html: string): string[] {
  return [...html.matchAll(/data-role="([^"]+)"/g)].map((m) => m[1]);
}

describe('applyRoleStyles — court process fixture', () => {
  const html = applyRoleStyles(WRIT, { profile: 'court_process' });
  const roles = rolesOf(html);

  it('classifies the caption and the suit number as caption', () => {
    expect(roles.slice(0, 4)).toEqual(['caption', 'caption', 'caption', 'caption']);
  });

  it('classifies BETWEEN/AND as party', () => {
    expect(roles).toContain('party');
  });

  it('classifies the process title', () => {
    expect(roles).toContain('processTitle');
    expect(html).toMatch(/data-role="processTitle"[^>]*>[\s\S]{0,120}STATEMENT OF CLAIM/);
  });

  it('classifies numbered paragraphs as body', () => {
    const numbered = html.match(/data-role="(body)"[^>]*>1\. The Claimant/);
    expect(numbered).toBeTruthy();
  });

  it('classifies (a) subparagraphs as subparagraph', () => {
    expect(roles).toContain('subparagraph');
    expect(html).toMatch(/data-role="subparagraph"[^>]*>\(a\) The Defendant contracted/);
  });

  it('classifies the block quote', () => {
    expect(roles).toContain('blockQuote');
  });

  it('classifies the date line, signature, franking and service blocks', () => {
    expect(roles).toContain('dateLine');
    expect(roles).toContain('signature');
    expect(roles).toContain('franking');
    expect(roles).toContain('service');
  });

  it('applies the role style (body 1.5, caption single)', () => {
    expect(html).toMatch(/<p style="[^"]*line-height:1\.5[^"]*" data-role="body"/);
    expect(html).toMatch(/<p style="[^"]*line-height:1(?:;|")[^"]*" data-role="caption"/);
  });
});

describe('applyRoleStyles — affidavit fixture', () => {
  const html = applyRoleStyles(AFFIDAVIT, { profile: 'affidavit' });
  const roles = rolesOf(html);

  it('classifies the jurat', () => {
    expect(roles).toContain('jurat');
    expect(html).toMatch(/data-role="jurat"[^>]*>SWORN TO/);
    expect(html).toMatch(/data-role="jurat"[^>]*>BEFORE ME/);
  });

  it('classifies numbered deposition paragraphs as body', () => {
    expect(roles).toContain('body');
  });
});

describe('applyRoleStyles — letter fixture', () => {
  const html = applyRoleStyles(LETTER, { profile: 'formal_letter' });
  const roles = rolesOf(html);

  it('classifies the salutation as letterAddress', () => {
    expect(roles).toContain('letterAddress');
    expect(html).toMatch(/data-role="letterAddress"[^>]*>Dear Sir,/);
  });

  it('classifies the letter body as body at 1.15', () => {
    expect(html).toMatch(/<p style="[^"]*line-height:1\.15[^"]*" data-role="body"/);
  });

  it('classifies the closing as signature', () => {
    expect(roles).toContain('signature');
  });
});

describe('finalizeDraftHtml — profile passthrough', () => {
  it('applies the court_process body (1.5) when a profile is supplied', () => {
    const html = finalizeDraftHtml('<p>1. The Claimant is a company.</p>', 'court_process');
    expect(html).toMatch(/line-height:1\.5/);
  });

  it('applies the contract body (1.15) for contract documents', () => {
    const html = finalizeDraftHtml('<p>The parties agree as follows.</p>', 'contract');
    expect(html).toMatch(/line-height:1\.15/);
  });
});

describe('applyRoleStyles — contract guarantees', () => {
  it('is idempotent', () => {
    const once = applyRoleStyles(WRIT, { profile: 'court_process' });
    const twice = applyRoleStyles(once, { profile: 'court_process' });
    expect(twice).toBe(once);
  });

  it('preserves a manual alignment', () => {
    const html = applyRoleStyles(WRIT, { profile: 'court_process' });
    expect(html).toMatch(/<p style="[^"]*text-align:right[^"]*" data-role="caption"[^>]*>SUIT NO/);
  });

  it('leaves unclassified paragraphs as body', () => {
    const html = applyRoleStyles('<p>An ordinary paragraph of prose.</p>');
    expect(html).toContain('data-role="body"');
  });

  it('returns empty input unchanged', () => {
    expect(applyRoleStyles('')).toBe('');
  });

  it('exposes a single-block role reader', () => {
    expect(blockRole('<p data-role="jurat">SWORN TO</p>')).toBe('jurat');
    expect(blockRole('<p>1. A numbered paragraph.</p>')).toBe('body');
  });
});
