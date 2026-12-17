/**
 * ROUND 53 (owner spec 2026-12-06) — the COURT-PRESENTABLE endorsement read.
 * Pure-module pins for src/utils/courtPresentableEndorsement.ts (same pattern
 * as the other pure-logic suites — no React, no Convex, no LLM).
 *
 * Pins the owner's exact scenario: a dictated/typed endorsement whose body
 * opens with conversational throat-clearing ("I need to report on what is
 * happening with this matter…"), carries spoken filler and repetition, and
 * buries follow-up obligations ("I need to obtain the appeal number") in
 * the prose:
 *   • the jacket sections parse (Date / Appearances / Next Adjourned Date);
 *   • the throat-clearing frame, filler and repetition are stripped from the
 *     PRESENTED body;
 *   • first-person obligations are pulled into follow-up actions in
 *     imperative form;
 *   • facts stay byte-identical (names, dates, figures);
 *   • the RAW content is never rewritten — the module only computes the
 *     presentation (what the timeline renders, what Edit edits is the raw).
 */

import { describe, expect, it } from 'vitest';
import { courtPresentableEndorsement, nextAdjournedDayKey } from '../../src/utils/courtPresentableEndorsement';

const OWNER_EXAMPLE = `Date: 03/12/2026

Appearances:
- Chigozie Ubah for the Defendant
- Claimant — representation unrecorded

Endorsement:
I need to report on what is happening with this matter. uh, the court did not sit. As I said earlier, the matter is on appeal. The matter is on appeal. I checked the appeals section and the commercial courts, and the appeal number is yet to be obtained. I need to obtain the appeal number. we will file the statement of defence once the appeal number is known.

Next Adjourned Date: 04/12/2026 — For Hearing`;

describe('jacket parsing — the standard Nigerian file record', () => {
  it('parses ISO and Nigerian day/month/year dates without locale guessing', () => {
    expect(nextAdjournedDayKey('2026-12-04')).toBe('2026-12-04');
    expect(nextAdjournedDayKey('04/12/2026 — For Hearing')).toBe('2026-12-04');
    expect(nextAdjournedDayKey('04-12-2026')).toBe('2026-12-04');
    expect(nextAdjournedDayKey('31/02/2026')).toBeNull();
    expect(nextAdjournedDayKey('not a date')).toBeNull();
  });

  it('parses Date, Appearances and Next Adjourned Date', () => {
    const p = courtPresentableEndorsement(OWNER_EXAMPLE);
    expect(p.dateLabel).toBe('03/12/2026');
    expect(p.appearances).toEqual(['- Chigozie Ubah for the Defendant', '- Claimant — representation unrecorded']);
    expect(p.nextAdjourned).toBe('04/12/2026 — For Hearing');
    expect(p.isStructured).toBe(true);
  });

  it('empty / null-ish content degrades cleanly (never throws)', () => {
    const p = courtPresentableEndorsement('');
    expect(p.body).toBe('');
    expect(p.isStructured).toBe(false);
    expect(p.actionItems).toEqual([]);
    expect(courtPresentableEndorsement(undefined as any).body).toBe('');
  });

  it('a legacy raw note (no jacket) keeps its text as the body, unstructured flag set', () => {
    const p = courtPresentableEndorsement('Matter came up today. Court did not sit.');
    expect(p.isStructured).toBe(false);
    expect(p.dateLabel).toBeNull();
    expect(p.appearances).toEqual([]);
    expect(p.body).toContain('Court did not sit.');
  });
});

describe('the spoken layer — throat-clearing, filler, repetition', () => {
  it("strips the owner's reporting frame — 'I need to report on what is happening with this matter'", () => {
    const p = courtPresentableEndorsement(OWNER_EXAMPLE);
    expect(p.body).not.toMatch(/report on what is happening/i);
    expect(p.body).not.toMatch(/^I need/i);
    expect(p.body.startsWith('The court did not sit')).toBe(true);
  });

  it('strips unambiguous spoken filler ("uh,")', () => {
    const p = courtPresentableEndorsement(OWNER_EXAMPLE);
    expect(p.body).not.toMatch(/\buh\b/i);
  });

  it('strips spoken repetition frames ("As I said earlier,")', () => {
    const p = courtPresentableEndorsement(OWNER_EXAMPLE);
    expect(p.body).not.toMatch(/as I said/i);
  });

  it('collapses an immediately repeated sentence', () => {
    const raw = `Endorsement:\nThe court did not sit. The court did not sit. The matter was adjourned.`;
    const p = courtPresentableEndorsement(raw);
    expect(p.body).toBe('The court did not sit. The matter was adjourned.');
  });

  it('drops a line that repeats the previous line verbatim', () => {
    const raw = `Endorsement:\nMatter adjourned to 15 January 2027.\nMatter adjourned to 15 January 2027.`;
    const p = courtPresentableEndorsement(raw);
    expect(p.body).toBe('Matter adjourned to 15 January 2027.');
  });

  it('flags hadStrippedFiller when the presentation differs from the raw body', () => {
    expect(courtPresentableEndorsement(OWNER_EXAMPLE).hadStrippedFiller).toBe(true);
    expect(courtPresentableEndorsement('Endorsement:\nThe court sat and delivered judgment.').hadStrippedFiller).toBe(false);
  });
});

describe('follow-up actions — obligations pulled out of the prose', () => {
  it("moves 'I need to obtain the appeal number' out of the body as an imperative", () => {
    const p = courtPresentableEndorsement(OWNER_EXAMPLE);
    expect(p.actionItems).toContain('Obtain the appeal number.');
    expect(p.body).not.toMatch(/I need to obtain/i);
  });

  it('splits run-on lowercase obligations into separate actions (obtained. we will file…)', () => {
    const p = courtPresentableEndorsement(OWNER_EXAMPLE);
    expect(p.actionItems.some((a) => a.startsWith('File the statement of defence'))).toBe(true);
  });

  it('leaves descriptive history in the body (no first-person obligation)', () => {
    const p = courtPresentableEndorsement(OWNER_EXAMPLE);
    expect(p.body).toContain('I checked the appeals section and the commercial courts');
  });

  it('no actions when the record has none', () => {
    const p = courtPresentableEndorsement('Endorsement:\nThe court sat and adjourned the matter to 15 January 2027.');
    expect(p.actionItems).toEqual([]);
  });
});

describe('fact integrity — nothing substantive is invented, reordered or lost', () => {
  it('names, dates and figures survive byte-identical', () => {
    const raw = `Date: 03/12/2026

Endorsement:
The court did not sit. Rent of ₦1,400,000 remains unpaid. Suit LD/1234/2026 is on appeal.

Next Adjourned Date: 04/12/2026 — For Hearing`;
    const p = courtPresentableEndorsement(raw);
    expect(p.body).toContain('₦1,400,000');
    expect(p.body).toContain('Suit LD/1234/2026');
    expect(p.nextAdjourned).toBe('04/12/2026 — For Hearing');
  });

  it('mid-sentence substance words are never touched (sum/thus/a are not filler)', () => {
    const raw = 'Endorsement:\nA sum of ₦50,000 was paid. Thus the balance is ₦10,000.';
    const p = courtPresentableEndorsement(raw);
    expect(p.body).toContain('A sum of ₦50,000 was paid');
    expect(p.body).toContain('Thus the balance is ₦10,000');
  });

  it('sentence-cases the presentation without altering words', () => {
    const raw = 'Endorsement:\nthe court did not sit. the matter was adjourned.';
    const p = courtPresentableEndorsement(raw);
    expect(p.body).toBe('The court did not sit. The matter was adjourned.');
  });
});
