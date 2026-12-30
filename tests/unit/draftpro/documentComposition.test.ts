// @vitest-environment jsdom
/**
 * PART C (document composition, 2026-12-30) — the C8 typography acceptance
 * tests.
 *
 * The old pin asserted the DEFECT: "every profile carries TNR 12pt / 1.5 /
 * justified" — all seven families identical. These tests replace it: they pin
 * the registry's DIFFERENTIATION, the semantic roles, the precedence chain
 * (including that a verified court requirement can never be overridden), the
 * DOCX WordprocessingML mapping, and that line spacing and paragraph spacing
 * are separate fields.
 *
 * The DOCX assertions run the REAL converter (convertHtmlToOoxml — the same
 * function exportHtmlToDocxBlob uses) and inspect the emitted
 * word/document.xml content, not the source code.
 */

import { describe, it, expect } from 'vitest';
import {
    FAMILY_BODY_DEFAULTS,
    ROLE_OVERRIDES,
    resolveComposition,
    compositionToWordSpacing,
    roleFromBlockDom,
    type VerifiedCourtRequirement,
} from '../../../src/legal/drafting/documentComposition';
import {
    DOCUMENT_PROFILES,
    DOCUMENT_PROFILE_LIST,
    guessDocumentProfile,
} from '../../../src/components/documents/draftpro/documentProfiles';

// jsdom-based DOCX conversion (the converter needs a DOM).
// convertHtmlToOoxml is imported lazily inside the suite so a jsdom-only
// failure does not break collection of the pure-registry tests.
async function convert(html: string, documentProfile?: string) {
    const { convertHtmlToOoxml } = await import('../../../src/utils/docxExport');
    return convertHtmlToOoxml(html, documentProfile ? { documentProfile } : {});
}

describe('PART C — the seven families are genuinely differentiated', () => {
    it('registers exactly the seven profile families of the master brief', () => {
        expect(Object.keys(DOCUMENT_PROFILES).sort()).toEqual([
            'affidavit', 'contract', 'court_process', 'formal_letter',
            'general', 'legal_opinion', 'written_address',
        ]);
        expect(DOCUMENT_PROFILE_LIST).toHaveLength(7);
    });

    it('court families keep the conservative 1.5 body rhythm; commercial families take 1.15', () => {
        // C4's table: court processes, affidavits and written addresses are
        // court filings — conservative 1.5 house default. Contracts, letters
        // and opinions are commercial documents — 1.15.
        expect(FAMILY_BODY_DEFAULTS.court_process.lineHeight).toBe(1.5);
        expect(FAMILY_BODY_DEFAULTS.affidavit.lineHeight).toBe(1.5);
        expect(FAMILY_BODY_DEFAULTS.written_address.lineHeight).toBe(1.5);
        expect(FAMILY_BODY_DEFAULTS.contract.lineHeight).toBe(1.15);
        expect(FAMILY_BODY_DEFAULTS.formal_letter.lineHeight).toBe(1.15);
        expect(FAMILY_BODY_DEFAULTS.legal_opinion.lineHeight).toBe(1.15);
        expect(FAMILY_BODY_DEFAULTS.general.lineHeight).toBe(1.15);
    });

    it('the profiles are NOT all identical anymore (the defect the old pin enforced)', () => {
        const seen = new Set<string>();
        for (const p of DOCUMENT_PROFILE_LIST) {
            seen.add([p.defaults.lineHeight, p.defaults.textAlign, p.bodyComposition.spaceAfterPt].join('|'));
        }
        // Seven families, more than one distinct composition: differentiation is real.
        expect(seen.size).toBeGreaterThan(1);
    });

    it('each profile resolves its body composition from the ONE registry', () => {
        for (const p of DOCUMENT_PROFILE_LIST) {
            expect(p.bodyComposition).toBe(FAMILY_BODY_DEFAULTS[p.id]);
        }
    });

    it('letters and general documents are left-aligned; court filings are justified', () => {
        expect(DOCUMENT_PROFILES.formal_letter.defaults.textAlign).toBe('left');
        expect(DOCUMENT_PROFILES.general.defaults.textAlign).toBe('left');
        expect(DOCUMENT_PROFILES.court_process.defaults.textAlign).toBe('justify');
        expect(DOCUMENT_PROFILES.contract.defaults.textAlign).toBe('justify');
    });
});

describe('PART C — line spacing and paragraph spacing are separate fields', () => {
    it('a role changes paragraph spacing WITHOUT touching line-height, and vice versa', () => {
        const body = resolveComposition('court_process', 'body');
        const operative = resolveComposition('court_process', 'operative_clause');
        // Operative provisions get MORE paragraph spacing…
        expect(operative.spaceBeforePt).toBeGreaterThan(body.spaceBeforePt);
        // …but the same internal line rhythm.
        expect(operative.lineHeight).toBe(body.lineHeight);

        const quote = resolveComposition('court_process', 'block_quote');
        // A quotation tightens the LINE spacing…
        expect(quote.lineHeight).toBeLessThan(body.lineHeight);
        // …independently of paragraph spacing.
        expect(quote.spaceAfterPt).not.toBe(body.spaceAfterPt);
    });

    it('no family or role simulates spacing with empty paragraphs — they are numeric fields', () => {
        for (const family of Object.keys(FAMILY_BODY_DEFAULTS) as Array<keyof typeof FAMILY_BODY_DEFAULTS>) {
            for (const role of Object.keys(ROLE_OVERRIDES) as Array<keyof typeof ROLE_OVERRIDES>) {
                const c = resolveComposition(family, role);
                expect(typeof c.lineHeight).toBe('number');
                expect(typeof c.spaceBeforePt).toBe('number');
                expect(typeof c.spaceAfterPt).toBe('number');
            }
        }
    });
});

describe('PART C — semantic roles compose correctly on top of the family', () => {
    it('a court caption is centred, kept together and glued to the next block', () => {
        const caption = resolveComposition('court_process', 'court_caption');
        expect(caption.align).toBe('center');
        expect(caption.keepTogether).toBe(true);
        expect(caption.keepWithNext).toBe(true);
    });

    it('the jurat and the signature block are never split', () => {
        expect(resolveComposition('affidavit', 'jurat').keepTogether).toBe(true);
        expect(resolveComposition('formal_letter', 'signature_block').keepTogether).toBe(true);
        expect(resolveComposition('affidavit', 'jurat').keepWithNext).toBe(true);
    });

    it('a nested clause gets a hanging indent; a block quotation gets both', () => {
        expect(resolveComposition('contract', 'nested_clause').hangingIndentPt).toBeGreaterThan(0);
        const q = resolveComposition('legal_opinion', 'block_quote');
        expect(q.hangingIndentPt).toBeGreaterThan(0);
        expect(q.lineHeight).toBe(1.3);
    });

    it('a contract clause in a contract is 1.15, but the same role in a court process stays 1.5', () => {
        // The registry does not apply the contract's rhythm to a court filing (C4).
        expect(resolveComposition('contract', 'operative_clause').lineHeight).toBe(1.15);
        expect(resolveComposition('court_process', 'operative_clause').lineHeight).toBe(1.5);
    });

    it('roles resolve from STRUCTURED attributes, not from the text content', () => {
        // A paragraph that says "IN THE HIGH COURT" in prose is still a BODY
        // paragraph — only the structural data-type makes a court caption.
        const el = document.createElement('p');
        el.textContent = 'IN THE HIGH COURT OF LAGOS STATE';
        expect(roleFromBlockDom(el)).toBe('body');
        const structural = document.createElement('div');
        structural.setAttribute('data-type', 'court-caption');
        expect(roleFromBlockDom(structural)).toBe('court_caption');
        const h1 = document.createElement('h1');
        expect(roleFromBlockDom(h1)).toBe('document_title');
        const jurat = document.createElement('div');
        jurat.setAttribute('data-type', 'jurat');
        expect(roleFromBlockDom(jurat)).toBe('jurat');
    });
});

describe('PART C — the C5 precedence chain', () => {
    it('a firm house style overrides the family default only where it speaks', () => {
        const base = resolveComposition('contract', 'body');
        const firm = resolveComposition('contract', 'body', { firmStyle: { spaceAfterPt: 12 } });
        expect(firm.spaceAfterPt).toBe(12);
        // Untouched fields keep the family value.
        expect(firm.lineHeight).toBe(base.lineHeight);
        expect(firm.align).toBe(base.align);
    });

    it('a VERIFIED court requirement wins over every house style, including a manual one', () => {
        const verified: VerifiedCourtRequirement = {
            court: 'Supreme Court of Nigeria',
            jurisdiction: 'NG-FCT',
            source: 'Supreme Court Rules (verified against the current instrument)',
            ruleReference: 'Order [verified]',
            effectiveDate: '2026-01-01',
            style: { lineHeight: 2, fontSizeNote: undefined } as any,
        };
        // A firm style that would loosen the spacing to 1.15…
        const resolved = resolveComposition('written_address', 'body', {
            firmStyle: { lineHeight: 1.15 },
            verifiedRequirement: verified,
        });
        // …cannot invalidate the verified mandatory requirement.
        expect(resolved.lineHeight).toBe(2);
    });

    it('with NO verified requirement, nothing is presented as a mandatory rule', () => {
        // The verified tier is empty today: every value a document receives is
        // an honestly-labelled house style (the registry has no mandatory flag).
        const resolved = resolveComposition('court_process', 'body');
        expect((resolved as any).mandatory).toBeUndefined();
    });
});

describe('PART C — DOCX WordprocessingML mapping (C6)', () => {
    it('maps points and line multiples to Word units correctly', () => {
        const sp = compositionToWordSpacing({ lineHeight: 1.5, spaceBeforePt: 12, spaceAfterPt: 8, align: 'justify', indentFirstLinePt: 0, hangingIndentPt: 18, keepWithNext: true, keepTogether: false });
        // 1pt = 20 twips; w:line is in 240ths under w:lineRule="auto".
        expect(sp.wBefore).toBe(240);
        expect(sp.wAfter).toBe(160);
        expect(sp.wLine).toBe(360);
        expect(sp.wLineRule).toBe('auto');
        expect(sp.wIndHanging).toBe(360);
    });

    it('a contract paragraph exports 1.15 spacing; a court paragraph exports 1.5', async () => {
        const contract = await convert('<p>A clause.</p>', 'contract');
        const court = await convert('<p>A pleading.</p>', 'court_process');
        const contractXml = contract.paragraphs.join('');
        const courtXml = court.paragraphs.join('');
        // 1.15 → w:line="276"; 1.5 → w:line="360".
        expect(contractXml).toContain('w:line="276"');
        expect(courtXml).toContain('w:line="360"');
    });

    it('paragraph spacing is NOT represented by empty paragraphs in the DOCX', async () => {
        const out = await convert('<p>First.</p><p>Second.</p>', 'court_process');
        // Two source paragraphs → exactly two w:p, spacing carried in w:spacing.
        expect(out.paragraphs.filter((p: string) => p.includes('<w:p>') || p.includes('<w:p ')).length).toBe(2);
        expect(out.paragraphs.join('')).toContain('w:after="160"');
        expect(out.paragraphs.join('')).not.toMatch(/<w:p><\/w:p>/);
    });

    it('a heading carries keepNext so Word keeps it with its section', async () => {
        const out = await convert('<h2>THE APPLICATION</h2>', 'court_process');
        expect(out.paragraphs.join('')).toContain('<w:keepNext/>');
    });

    it('the manual override the lawyer set survives into Word (C7)', async () => {
        // A paragraph with an inline line-height (a selection-based manual
        // override) must export THAT value, not the family default.
        const out = await convert('<p style="line-height: 2">Doubled.</p>', 'contract');
        expect(out.paragraphs.join('')).toContain('w:line="480"');
    });
});

describe('PART C — profile resolution for the acceptance document set', () => {
    const acceptance: Array<[string, string]> = [
        ['statement_of_claim', 'court_process'],
        ['statement_of_defence', 'court_process'],
        ['supporting_affidavit', 'affidavit'],
        ['final_written_address', 'written_address'],
        ['legal_opinion', 'legal_opinion'],
        ['tenancy_or_lease_agreement', 'contract'],
        ['formal_demand_letter', 'formal_letter'],
        ['engagement_letter', 'formal_letter'],
    ];

    for (const [title, expected] of acceptance) {
        it(`${title} resolves to the ${expected} family and a real composition`, () => {
            const profile = guessDocumentProfile(title);
            expect(profile.id).toBe(expected);
            const body = resolveComposition(profile.id, 'body');
            expect(body.lineHeight).toBeGreaterThan(0);
            expect(body.spaceAfterPt).toBeGreaterThan(0);
            expect(DOCUMENT_PROFILES[profile.id].bodyComposition).toBe(FAMILY_BODY_DEFAULTS[profile.id]);
        });
    }
});
