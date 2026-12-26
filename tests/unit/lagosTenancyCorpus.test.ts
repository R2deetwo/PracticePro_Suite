/**
 * lagosTenancyCorpus.test.ts — the Nigerian statutory knowledge test
 * ===========================================================================
 * Owner directive §3.3: ALOA must be able to answer questions about the
 * Tenancy Law of Lagos State 2011 from the INTERNAL corpus, without a
 * successful web search. The corpus now carries the provisions the triggering
 * query needed (s.1 application + exempted areas, s.13 notice ladder, s.44
 * self-help prohibition), each honestly marked as needing founder review.
 *
 *   §1 instrument presence  the Tenancy Law of Lagos State 2011 is an
 *                           indexed statute with a jurisdiction key.
 *   §2 s.1(3) exempted      the four listed areas + the Governor's Order
 *                           power; Lekki is NOT on the list (the expected
 *                           research position, qualified).
 *   §3 s.44                 forcible self-help eviction is an offence; the
 *                           provision is grounded in the statutory text.
 *   §4 s.13                 the notice-to-quit ladder (yearly → six months).
 *   §5 honesty contract     statute text is distinguished from practice
 *                           notes; every new provision carries its
 *                           verification status; NO case authorities are
 *                           fabricated anywhere in the corpus seed.
 */
import { describe, expect, it } from 'vitest';
import { PROVISIONS, LAGOS_INSTRUMENTS, CORPUS_VERSION } from '../../convex/legalCorpus';

const TENANCY_PROVISIONS = PROVISIONS.filter(p => p.instrumentKey === 'lagos_tenancy_law_2011');

describe('§1 the Tenancy Law of Lagos State 2011 is indexed', () => {
    it('exists as an in-force Lagos statute', () => {
        const instrument = LAGOS_INSTRUMENTS.find(i => i.key === 'lagos_tenancy_law_2011');
        expect(instrument).toBeTruthy();
        expect(instrument?.kind).toBe('statute');
        expect(instrument?.status).toBe('in_force');
        expect(instrument?.jurisdictionKey).toBe('Lagos');
        expect(String(instrument?.summary)).toContain('exempted areas');
    });

    it('carries statutory provisions, not only practice guides', () => {
        const statutory = TENANCY_PROVISIONS.filter(p => /^s\.\s/.test(p.ref));
        expect(statutory.length).toBeGreaterThanOrEqual(4);
    });
});

describe('§2 s.1(3) — the exempted areas', () => {
    const provision = TENANCY_PROVISIONS.find(p => p.ref === 's. 1(3)');

    it('is seeded with the four listed areas', () => {
        expect(provision).toBeTruthy();
        const text = String(provision?.text || '');
        for (const area of ['Apapa', 'Ikeja GRA', 'Ikoyi', 'Victoria Island']) {
            expect(text).toContain(area);
        }
    });

    it('records the Governor\'s Order power (the list is exhaustive of the executive power)', () => {
        const text = String(provision?.text || '');
        expect(text.toLowerCase()).toContain('governor');
        expect(text.toLowerCase()).toContain('gazette');
    });

    it('states the expected research position for Lekki — qualified, not absolute', () => {
        const text = String(provision?.text || '');
        // The applicability analysis: Lekki Phase 1 is NOT among the exempted
        // areas, subject to verification of any Gazette orders.
        expect(text).toContain('Lekki Phase 1');
        expect(text.toLowerCase()).toContain('not among the listed exempted areas');
        // The qualification is carried — never presented as unquestionable.
        expect(text.toLowerCase()).toContain('verification');
    });
});

describe('§3 s.44 — self-help eviction is an offence', () => {
    const provision = TENANCY_PROVISIONS.find(p => p.ref === 's. 44');

    it('is seeded with the statutory content', () => {
        expect(provision).toBeTruthy();
        const text = String(provision?.text || '');
        expect(text.toLowerCase()).toContain('forcibly eject');
        expect(text.toLowerCase()).toContain('threatens or molests');
        expect(text).toContain('250,000');
        expect(text.toLowerCase()).toContain('six months');
    });

    it('grounds the interpretation in the provision, not a user assertion', () => {
        const text = String(provision?.text || '');
        // The interpretation (changing locks falls within the prohibition) is
        // tied to the statutory words, and possession is court-ordered.
        expect(text.toLowerCase()).toContain('locks');
        expect(text.toLowerCase()).toContain('through the court');
    });
});

describe('§4 s.13 — the notice ladder', () => {
    const provision = TENANCY_PROVISIONS.find(p => p.ref === 's. 13');

    it('carries the yearly-tenant notice period and the fixed-term rule', () => {
        expect(provision).toBeTruthy();
        const text = String(provision?.text || '');
        expect(text.toLowerCase()).toContain('six months for a yearly tenant');
        expect(text).toContain('TL5');
        expect(text.toLowerCase()).toContain('seven-day');
    });
});

describe('§5 the honesty contract', () => {
    it('statutory summaries are distinguished from practice notes', () => {
        const s44 = TENANCY_PROVISIONS.find(p => p.ref === 's. 44');
        expect(s44?.textType).toBe('summary');
        const guide = TENANCY_PROVISIONS.find(p => p.ref.startsWith('Practice Guide'));
        expect(guide?.textType).toBe('practice_note');
    });

    it('every new statutory provision carries a verification status', () => {
        for (const p of TENANCY_PROVISIONS.filter(x => /^s\.\s/.test(x.ref))) {
            expect(p.verificationStatus).toBe('needs_founder_review');
        }
    });

    it('no case authorities are fabricated in the tenancy provisions', () => {
        // "X v. Y" case-citation pattern — the corpus must not contain
        // invented judicial authorities to satisfy retrieval tests.
        const casePattern = /\b[A-Z][A-Za-z'’-]+\s+v\.?\s+[A-Z][A-Za-z'’-]+\s*\(/;
        for (const p of TENANCY_PROVISIONS) {
            expect(casePattern.test(String(p.text || ''))).toBe(false);
        }
    });

    it('the corpus version advanced with this expansion', () => {
        expect(CORPUS_VERSION).toBe('2026-12-27.1');
    });
});
