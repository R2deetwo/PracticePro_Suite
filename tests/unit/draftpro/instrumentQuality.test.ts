/**
 * Phase 2 (owner brief 2026-12-29) — instrument quality.
 *  §2.1 writ spelling + two-sided structure, §2.2 conventional parties block,
 *  §2.3 auto-fill (date, firm, court), §2.4 placeholder discipline + note strip,
 *  §2.5 numbering, §2.7 skeleton coverage, §2.9 companion ordering.
 */
import { describe, it, expect } from 'vitest';
import { hydrate } from '../../../src/legal/drafting/hydrate';
import { minimalBlueprint } from '../../../src/legal/drafting/blueprint';
import { assembleBundle, collectProseSlotSpecs, validateProseFill } from '../../../src/legal/drafting/assemble';
import { bundleToHtml } from '../../../src/legal/drafting/astToHtml';
import { reliefsBlock } from '../../../src/legal/drafting/templates/shared';
import { DOCUMENT_TYPE_CATEGORIES, DOCUMENT_TYPES, orderCompanions } from '../../../src/legal/drafting/documentTypes';
import { detectCourtInText } from '../../../src/legal/drafting/jurisdictionProfiles';
import { finalizeDraftHtml, findInstructionStylePlaceholders, isInstructionStylePlaceholder } from '../../../src/utils/draftHtml';
import { getSkeleton, getCourtTierInstruction } from '../../../src/constants/litigationSkeletons';
import { TEMPLATES } from '../../../src/legal/drafting/templates/registry';
import type { DocumentType } from '../../../src/legal/drafting/documentTypes';

function blueprintFor(documentType: DocumentType) {
    return { ...minimalBlueprint(''), documents: [{ documentCategory: DOCUMENT_TYPE_CATEGORIES[documentType], documentType, order: 1 }] };
}

function renderWrit(opts: { courtHint?: string | null; firm?: { name: string; address: string; email: string | null; phone: string | null } | null } = {}) {
    const blueprint = blueprintFor('writ_of_summons');
    const ctx = hydrate({
        blueprint,
        matter: null,
        firm: opts.firm === undefined ? ({ name: 'Teeters & Co', address: '12 Marina Road, Lagos Island', email: 'teeters@example.ng', phone: '+234 801 234 5678' } as any) : (opts.firm as any),
        user: { name: 'Teeters', barNumber: 'Lagos/2015/1234' },
        caseNotes: [],
        courtHint: opts.courtHint ?? null,
    });
    const specs = collectProseSlotSpecs(blueprint);
    const fills: Record<number, Record<string, string>> = { 0: {} };
    for (const s of specs) fills[0][s.spec.key] = 'The Claimant\'s claim is for [RELIEF SOUGHT] arising from [BRIEF FACTS].';
    return { ctx, html: bundleToHtml(assembleBundle({ blueprint, ctx, fills })) };
}

describe('§2.1 / §2.2 / §2.3 — writ of summons render', () => {
    it('is two-sided, spells INDORSEMENT, stamps the full date and fills the firm', () => {
        const { html, ctx } = renderWrit({ courtHint: 'High Court of Lagos State' });
        expect(html).toContain('INDORSEMENT OF CLAIM');
        expect(html).not.toContain('INDEORSEMENT');
        expect(html).toMatch(/WRIT OF SUMMONS/);
        // two-sided: a page break between the face and the reverse
        expect(html).toMatch(/page-break/i);
        expect(html).toMatch(/\(REVERSE OF THE WRIT SHEET\)/);
        // §2.3 court name from the profile, never a placeholder
        expect(ctx.jurisdiction.key).toBe('lagos_high_court');
        expect(html).toContain('IN THE HIGH COURT OF LAGOS STATE');
        // §2.3 full current date, no split [DAY]/[MONTH]
        expect(html).toMatch(/DATED at Ikeja this \d{1,2} [A-Z][a-z]+ \d{4}/);
        expect(html).not.toMatch(/data-label="DAY"|data-label="MONTH"/);
        // Verified Lagos figures (High Court of Lagos State (Civil Procedure) Rules 2019):
        // 42-day appearance; 6-month service, 3-month renewals, 12-month maximum.
        expect(html).toContain('within forty-two (42) days after service of this Writ on them, inclusive of the day of such service');
        expect(html).toContain('NOTE: This Writ is to be served within six (6) months from the date of issue and may be renewed for a further three (3) months on not more than two occasions; no writ is valid for more than twelve (12) months from the date of first issuance (High Court of Lagos State (Civil Procedure) Rules 2019).');
        expect(html).not.toContain('[RULE TO BE CONFIRMED — appearance period]');
        // §2.3 firm + counsel from the record
        expect(html).toContain('Teeters &amp; Co');
        expect(html).toContain('Teeters');
        expect(html).toContain('12 Marina Road, Lagos Island');
    });

    it('treats the onboarding sentinel "Address Pending" as a missing address', () => {
        const { html } = renderWrit({ firm: { name: 'Teeters & Co', address: 'Address Pending', email: null, phone: null } });
        expect(html).not.toContain('Address Pending');
        expect(html).toMatch(/data-label="FIRM ADDRESS"/);
        expect(html).toMatch(/data-label="FIRM EMAIL"|data-label="EMAIL"/);
    });

    it('renders the conventional vertical parties block (no dotted leader)', () => {
        const { html } = renderWrit();
        expect(html).not.toContain('dotted #111');
        expect(html).toContain('data-type="party-row" data-designation="CLAIMANT"');
        expect(html).toContain('data-designation="DEFENDANT"');
        expect(html).toMatch(/data-label="CLAIMANT ADDRESS"/);
        expect(html).toMatch(/data-label="DEFENDANT ADDRESS"/);
        // "AND" centred between the parties
        expect(html).toMatch(/text-align: center;">AND</);
    });

    it('detects the court the lawyer named when the matter carries none', () => {
        expect(detectCourtInText('Draft a writ of summons in the High Court of Lagos State.')).toBe('High Court of Lagos State');
        expect(detectCourtInText('Draft an originating summons at the Federal High Court, Lagos Division')).toBe('Federal High Court');
        expect(detectCourtInText('Draft a notice of appeal')).toBeNull();
        const { ctx } = renderWrit({ courtHint: detectCourtInText('Draft a sample writ of summons in Lagos before the High Court of Lagos State') });
        expect(ctx.jurisdiction.key).toBe('lagos_high_court');
    });
});

describe('§2.4 — placeholder discipline and note stripping', () => {
    it('flags instruction-style placeholders and passes short noun placeholders', () => {
        expect(isInstructionStylePlaceholder('DESCRIPTION OF CLAIMANT, E.G., CORPORATE BODY OR PRIVATE INDIVIDUAL')).toBe(true);
        expect(isInstructionStylePlaceholder('Insert the date the agreement was signed')).toBe(true);
        expect(isInstructionStylePlaceholder('one two three four five six seven')).toBe(true);
        expect(isInstructionStylePlaceholder('CLAIMANT ADDRESS')).toBe(false);
        expect(isInstructionStylePlaceholder('DATE OF AGREEMENT')).toBe(false);
        const html = finalizeDraftHtml('<p>[DESCRIPTION OF CLAIMANT, E.G., CORPORATE BODY]</p><p>[CLAIMANT ADDRESS]</p><p>See [BREACH PARTICULARS].</p>');
        expect(findInstructionStylePlaceholders(html)).toEqual(['DESCRIPTION OF CLAIMANT, E.G., CORPORATE BODY']);
    });

    it('strips bracketed notes and Note: paragraphs from the body (finalizer and validator)', () => {
        const raw = '<p>1. The Claimant\'s claim is for [RELIEF SOUGHT].</p><p>[NOTE: Specific material facts, dates, amounts were not provided by the instructing solicitor and must be inserted before this process is filed at the registry.]</p><p>Note: confirm the date of service before filing.</p><p>2. The Defendant refuses to pay.</p>';
        const out = finalizeDraftHtml(raw);
        expect(out).not.toMatch(/NOTE:|Note:/);
        expect(out).toContain('[RELIEF SOUGHT]'.replace('[RELIEF SOUGHT]', 'data-label="RELIEF SOUGHT"'));
        expect(out).toContain('The Defendant refuses to pay.');
        const v = validateProseFill({ key: 'k', label: 'L', maxLength: 2000, shape: 'prose', contract: '', factsOnly: false } as any, '1. Fact one. [NOTE: check the date] 2. Fact two.', []);
        expect(v.ok).toBe(true);
        expect(v.text).not.toContain('NOTE');
        expect(v.text).toContain('Fact one.');
    });
});

describe('§2.5 — numbering has a single owner', () => {
    it('drops bare numeral lines from prose fills', () => {
        const blueprint = blueprintFor('writ_of_summons');
        const ctx = hydrate({ blueprint, matter: null, firm: null, user: null, caseNotes: [] });
        const specs = collectProseSlotSpecs(blueprint);
        const fills: Record<number, Record<string, string>> = { 0: { [specs[0].spec.key]: '1.\n\n1. The Claimant\'s claim is for [RELIEF SOUGHT].\n\n2. The Defendant has refused to pay.' } };
        const html = bundleToHtml(assembleBundle({ blueprint, ctx, fills }));
        expect(html).not.toMatch(/<p>1\.<\/p>/);
        expect(html.match(/<p>1\. The Claimant/g)?.length).toBe(1);
        expect(html).toContain('<p>2. The Defendant has refused to pay.</p>');
    });

    it('strips model numerals inside <ol> blocks and never emits an empty <li>', () => {
        const blueprint = { ...minimalBlueprint(''), dictated: { ...minimalBlueprint('').dictated, reliefs: ['1. An order for payment of [CLAIM AMOUNT].', '2.', '(2) Interest at [RATE] per annum.'] }, documents: [{ documentCategory: DOCUMENT_TYPE_CATEGORIES.statement_of_claim, documentType: 'statement_of_claim' as DocumentType, order: 1 }] };
        const ctx = hydrate({ blueprint, matter: null, firm: null, user: null, caseNotes: [] });
        const block = reliefsBlock(ctx, { key: 'reliefs', label: 'Reliefs', maxLength: 2000, shape: 'numbered', contract: '' } as any, {});
        const html = bundleToHtml({ bundleId: 'b', documents: [{ id: 'd0', documentType: 'statement_of_claim', blocks: [block] }] } as any);
        // Raw bundle HTML keeps single-bracket model placeholders as text;
        // finalizeDraftHtml turns them into pills afterwards.
        expect(html).toContain('<li><p>An order for payment of [CLAIM AMOUNT].</p></li>');
        expect(html).toContain('<li><p>Interest at');
        expect(html).not.toMatch(/<li><p>\d+\.\s*<\/p>/);
        expect(html).not.toContain('1. 1.');
    });
});

describe('§2.7 / §2.9 — skeleton coverage, court tiers, companion ordering', () => {
    it('every litigation_process type now has a skeleton', () => {
        const litigation = DOCUMENT_TYPES.filter((t) => DOCUMENT_TYPE_CATEGORIES[t] === 'litigation_process');
        expect(litigation.length).toBe(25);
        for (const t of litigation) expect(getSkeleton(t), t).toBeDefined();
        expect(getSkeleton('writ_of_summons')?.neverOmit).toContain('indorsement of claim on the reverse');
    });

    it('offers High Court, Magistrate and Federal High Court tier instructions without inventing rule text', () => {
        expect(getCourtTierInstruction('high', 'lagos').caption).toMatch(/HIGH COURT/);
        expect(getCourtTierInstruction('magistrate', 'lagos').caption).toMatch(/MAGISTRATE/);
        const federal = getCourtTierInstruction('federal', null);
        expect(federal.caption).toContain('IN THE FEDERAL HIGH COURT OF NIGERIA');
        expect(federal.rulesCitation).toContain('[RULE TO BE CONFIRMED]');
    });

    it('orders companions by filing logic (writ before statement of claim)', () => {
        expect(orderCompanions(['statement_of_claim', 'supporting_affidavit', 'writ_of_summons'])[0]).toBe('writ_of_summons');
    });
});
