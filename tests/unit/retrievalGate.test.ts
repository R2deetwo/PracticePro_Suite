/**
 * PHASE 4.3 (retrieval grounding for bound threads, 2026-12-29) — the ONE
 * decision for whether the Rules & Forms corpus tier runs.
 *
 * Add-only: nothing here weakens an existing pin. The behaviour under pin is
 * the prompt's own acceptance line: "a paraphrased procedural question with no
 * gate keyword on a bound thread reaches the corpus tier; the same question on
 * an unbound thread behaves as before."
 */
import { describe, it, expect } from 'vitest';
import { corpusGateOpen } from '../../src/components/aloa/retrievalGate';
import { isSmallTalkMessage } from '../../src/utils/intentGate';

/** The existing keyword gate, copied from the chat surface so the test exercises real inputs. */
const WANTS_LEGAL_LOOKUP =
    /\b(rule|rules|order|form|forms|court|courts|file|filing|procedure|jurisdiction|limitation|service|appeal|costs?|fees?|affidavit|writ|summons|motion|pleading|pleadings|CAC|registry|probate|garnishee|tenancy\s+law|evidence|CAMA|constitution|incorporat\w*|annual\s+return|governor'?s?\s+consent|notice\s+to\s+quit|enforce\w*|judgment|injunction)\b/i;

const wants = (text: string) => WANTS_LEGAL_LOOKUP.test(text);

describe('corpusGateOpen — the bound-thread rule', () => {
    it('a paraphrased procedural question with NO gate keyword reaches the corpus on a bound thread', () => {
        const q = 'How do I get the other side to put their case in writing before we go back to the judge?';
        expect(wants(q)).toBe(false); // the keyword gate would have missed it
        expect(corpusGateOpen({ boundToMatter: true, content: q, wantsLegalLookup: wants(q) })).toBe(true);
    });

    it('the same question on an unbound thread behaves as before (keyword gate, so closed)', () => {
        const q = 'How do I get the other side to put their case in writing before we go back to the judge?';
        expect(corpusGateOpen({ boundToMatter: false, content: q, wantsLegalLookup: wants(q) })).toBe(false);
    });

    it('a keyword question opens the tier on BOTH kinds of thread (nothing regressed for unbound threads)', () => {
        const q = 'What is the procedure for filing a motion on notice?';
        expect(wants(q)).toBe(true);
        expect(corpusGateOpen({ boundToMatter: true, content: q, wantsLegalLookup: wants(q) })).toBe(true);
        expect(corpusGateOpen({ boundToMatter: false, content: q, wantsLegalLookup: wants(q) })).toBe(true);
    });

    it('a trivial message on a bound thread does NOT run the corpus (the existing intentGate trivial check)', () => {
        for (const trivial of ['hello', 'good morning', 'ok', 'thanks', '', '   ']) {
            expect(isSmallTalkMessage(trivial)).toBe(true);
            expect(corpusGateOpen({ boundToMatter: true, content: trivial, wantsLegalLookup: false })).toBe(false);
        }
    });

    it('a short substantive instruction on a bound thread runs the corpus even though it is short', () => {
        expect(corpusGateOpen({ boundToMatter: true, content: 'Summarise where this matter stands.', wantsLegalLookup: false })).toBe(true);
    });

    it('a trivial message never opens the tier on an unbound thread even if a keyword somehow matched', () => {
        // Unbound threads are governed by the keyword gate alone — unchanged, even for short text.
        expect(corpusGateOpen({ boundToMatter: false, content: 'hello court', wantsLegalLookup: true })).toBe(true);
        expect(corpusGateOpen({ boundToMatter: false, content: 'hello', wantsLegalLookup: false })).toBe(false);
    });

    it('a bound thread with only attachments (empty text) does not retrieve — nothing to retrieve by', () => {
        expect(corpusGateOpen({ boundToMatter: true, content: '', wantsLegalLookup: true })).toBe(false);
    });
});
