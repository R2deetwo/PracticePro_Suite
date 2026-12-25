/**
 * legalRuleEngines.test.ts — Master Blueprint CHUNK 2 engines (2026-12-17):
 * courtRules (Supreme Court Rules 2024 Order 4 Rule 15), frep (FREP 2009),
 * enforcement (SCPA chains + post-judgment interest), affidavits (Evidence
 * Act s.115/119 builder) and the ethics gate.
 *
 * House contract: every statutory figure carries its source; the hearsay
 * gate is a HARD error; the stripper removes argumentative content with
 * reasons; the foreclosure text is exact.
 */
import { describe, it, expect } from 'vitest';

import {
  computeScFilingPosition,
  SC_FORECLOSURE_NOTICE,
  SC_ORDER4_RULE15_RULE_TEXT,
} from '../../src/legal/courtRules';
import {
  computeFrepTimeline,
  checkServiceHours,
  FREP_LIMITATION_NOTE,
  FREP_SERVICE_WINDOW,
} from '../../src/legal/frep';
import {
  computeGarnisheePlan,
  computeFifaPlan,
  computeCommittalPlan,
  computePostJudgmentInterest,
  JUDGMENT_SUMMONS_NOTE,
  COMMITTAL_CLEAR_DAYS,
} from '../../src/legal/enforcement';
import {
  buildAffidavit,
  stripArgumentativeContent,
  OATH_CLAUSE,
  SEC119_5_ALTERATION_JURAT_CLAUSE,
  HEARSAY_REQUIRED_FIELDS,
} from '../../src/legal/affidavits';
import { checkLawyerFilingCompliance } from '../../src/legal/ethics';

describe('courtRules — Supreme Court Rules 2024 Order 4 Rule 15', () => {
  const DUE = '2026-06-30';

  it('carries the verbatim rule text and the exact foreclosure notice', () => {
    expect(SC_ORDER4_RULE15_RULE_TEXT).toContain('automatically extended in the first instance for the same period');
    expect(SC_ORDER4_RULE15_RULE_TEXT).toContain('except in an appeal against death sentence');
    expect(SC_FORECLOSURE_NOTICE).toBe('Foreclosed under Order 4 Rule 15 Supreme Court Rules 2024. No further extension permitted.');
  });

  it('computes the three same-period windows, penalty from stage 2, then foreclosure', () => {
    const within = computeScFilingPosition({ prescribedPeriodDays: 10, originalDueDate: DUE, extensionsUsed: 0 });
    expect(within.stage).toBe('within_time');
    expect(within.windowEndsOn).toBe(DUE);
    expect(within.penaltyApplies).toBe(false);

    const first = computeScFilingPosition({ prescribedPeriodDays: 10, originalDueDate: DUE, extensionsUsed: 1 });
    expect(first.stage).toBe('first_extension');
    expect(first.windowEndsOn).toBe('2026-07-10'); // same period, of right
    expect(first.penaltyApplies).toBe(false);

    const second = computeScFilingPosition({ prescribedPeriodDays: 10, originalDueDate: DUE, extensionsUsed: 2 });
    expect(second.stage).toBe('second_extension');
    expect(second.windowEndsOn).toBe('2026-07-20');
    expect(second.penaltyApplies).toBe(true);

    const third = computeScFilingPosition({ prescribedPeriodDays: 10, originalDueDate: DUE, extensionsUsed: 3 });
    expect(third.stage).toBe('foreclosed');
    expect(third.windowEndsOn).toBeNull();
    expect(third.foreclosureNotice).toBe(SC_FORECLOSURE_NOTICE);
  });

  it('honours the sole exception — an appeal against a death sentence', () => {
    const res = computeScFilingPosition({
      prescribedPeriodDays: 10,
      originalDueDate: DUE,
      extensionsUsed: 3,
      appealAgainstDeathSentence: true,
    });
    expect(res.stage).toBe('death_sentence_exception');
    expect(res.foreclosureNotice).toBeNull();
    expect(res.explanation).toMatch(/death sentence/i);
  });

  it('rejects impossible inputs', () => {
    expect(() => computeScFilingPosition({ prescribedPeriodDays: 0, originalDueDate: DUE, extensionsUsed: 0 })).toThrow(/positive/);
    expect(() => computeScFilingPosition({ prescribedPeriodDays: 10, originalDueDate: DUE, extensionsUsed: 4 as any })).toThrow(/three/);
    expect(() => computeScFilingPosition({ prescribedPeriodDays: 10, originalDueDate: '30-06-2026', extensionsUsed: 0 })).toThrow(/ISO/);
  });
});

describe('frep — FREP Rules 2009', () => {
  it('encodes the limitation exemption (Order III Rule 1) and never bars a rights action', () => {
    expect(FREP_LIMITATION_NOTE).toContain('Order III Rule 1');
    expect(FREP_LIMITATION_NOTE).toContain('do not apply');
  });

  it('validates the 6:00–18:00 service window', () => {
    expect(FREP_SERVICE_WINDOW.startHour).toBe(6);
    expect(FREP_SERVICE_WINDOW.endHour).toBe(18);
    const inside = checkServiceHours('2026-03-02T10:30:00');
    expect(inside.verdict).toBe('in_window');
    const outside = checkServiceHours('2026-03-02T20:30:00');
    expect(outside.verdict).toBe('outside_window');
    expect(outside.note).toMatch(/counsel/i); // surfaces, never voids
  });

  it('computes the 7/5/5/7 urgent track with citations and verify flags', () => {
    const res = computeFrepTimeline({ filingDate: '2026-03-02', servedOn: '2026-03-03' });
    expect(res.steps).toHaveLength(4);
    expect(res.steps[0].dueOn).toBe('2026-03-09'); // filing + 7
    expect(res.steps[1].dueOn).toBe('2026-03-08'); // served + 5
    expect(res.steps[2].dueOn).toBe('2026-03-13'); // prior step + 5
    expect(res.steps[3].dueOn).toBe('2026-03-09'); // filing + 7 (exchange closes)
    // Verified figures carry no verify flag; framework figures do.
    expect(res.steps[0].counselVerify).toBe(false);
    expect(res.steps[1].counselVerify).toBe(true);
    expect(res.limitationExemption).toMatch(/Order III/);
  });
});

describe('enforcement — Sheriffs and Civil Process Act chains', () => {
  it('garnishee: Form 25 → Form 26 nisi → absolute with the 14-day service gate', () => {
    const res = computeGarnisheePlan({ nisiServedOn: '2026-05-01' });
    expect(res.earliestAbsoluteHearingOn).toBe('2026-05-15');
    expect(res.entries.map((e) => e.form)).toEqual(['Form 25', 'Form 26 (nisi)', 'Order Absolute']);
    expect(res.entries[2].dueOn).toBe('2026-05-15');
    expect(res.entries[2].counselVerify).toBe(false);
  });

  it('FiFa: attachment → 15-day holding → sale; immovable property goes absolute after 21 days', () => {
    const movable = computeFifaPlan({ attachedOn: '2026-04-01' });
    expect(movable.saleNotBeforeOn).toBe('2026-04-16');
    expect(movable.absoluteOn).toBeNull();
    expect(movable.entries.find((e) => e.step.includes('auction'))!.counselVerify).toBe(true); // framework figure flagged

    const immovable = computeFifaPlan({ attachedOn: '2026-04-01', immovable: true });
    expect(immovable.absoluteOn).toBe('2026-05-07'); // sale + 21
    expect(immovable.entries.some((e) => /ABSOLUTE/i.test(e.step))).toBe(true);
  });

  it('committal: Form 48 → Form 49 needs TWO CLEAR DAYS; shorter gaps are refused', () => {
    expect(COMMITTAL_CLEAR_DAYS).toBe(2);
    const plan = computeCommittalPlan({ form48ServedOn: '2026-02-10' });
    expect(plan.earliestForm49On).toBe('2026-02-13'); // 10 + 2 clear days → 13
    expect(plan.defect).toBeNull();

    const defective = computeCommittalPlan({ form48ServedOn: '2026-02-10', form49ServedOn: '2026-02-11' });
    expect(defective.defect).toMatch(/TWO CLEAR DAYS/);

    const ok = computeCommittalPlan({ form48ServedOn: '2026-02-10', form49ServedOn: '2026-02-13' });
    expect(ok.defect).toBeNull();
  });

  it('judgment summons cap and post-judgment interest at 10% in exact kobo', () => {
    expect(JUDGMENT_SUMMONS_NOTE).toContain('6 weeks');
    const res = computePostJudgmentInterest({ judgmentDebtKobo: 10_000_000, days: 365 });
    expect(res.interestKobo).toBe(1_000_000); // 10% of ₦100,000
    expect(res.totalDueKobo).toBe(11_000_000);
    const half = computePostJudgmentInterest({ judgmentDebtKobo: 1_000_000, days: 182 });
    expect(half.interestKobo).toBe(49_863); // (100000 × 182 + 182)/365 = 49863 (half-up)
    expect(() => computePostJudgmentInterest({ judgmentDebtKobo: -1, days: 5 })).toThrow(/kobo/);
  });
});

describe('affidavits — Evidence Act builder', () => {
  const base = {
    court: 'High Court of the Federal Capital Territory',
    division: 'Abuja',
    suitNumber: 'FCT/HC/CV/1204/2026',
    motionNumber: 'M/5521/2026',
    madeOnBehalfOf: 'the Plaintiff',
    deponent: {
      fullName: 'Ada Obi',
      gender: 'female' as const,
      citizenship: 'Nigeria',
      occupation: 'Accountant',
      address: '12 Kingsway Road, Ikoyi, Lagos',
    },
    swornOn: '2026-12-17',
    swornAt: 'Abuja',
  };

  it('builds the unnumbered heading block, deponent introduction and Consent & Authority paragraph', () => {
    const res = buildAffidavit({
      ...base,
      facts: [{ text: 'the defendant executed a written contract of sale on 3 March 2026.', withinPersonalKnowledge: true }],
    });
    if (!res.ok) throw new Error(res.errors.join('; '));
    expect(res.affidavit.heading[0]).toBe('IN THE HIGH COURT OF THE FEDERAL CAPITAL TERRITORY');
    expect(res.affidavit.heading.some((l) => l.startsWith('SUIT NO:'))).toBe(true);
    expect(res.affidavit.heading.some((l) => l.startsWith('MOTION NO:'))).toBe(true);
    expect(res.affidavit.deponentIntroduction).toEqual([
      'NAME: Ada Obi',
      'GENDER: Female',
      'CITIZENSHIP: Nigeria',
      'OCCUPATION: Accountant',
      'ADDRESS: 12 Kingsway Road, Ikoyi, Lagos',
    ]);
    const para2 = res.affidavit.paragraphs.find((p) => p.number === '2.');
    expect(para2!.text).toMatch(/consent and authority of the Plaintiff/);
    expect(res.affidavit.paragraphs[res.affidavit.paragraphs.length - 1].text).toBe(OATH_CLAUSE);
  });

  it('enforces the s.115 hearsay gate as a HARD error naming every missing field', () => {
    const res = buildAffidavit({
      ...base,
      facts: [{ text: 'the site engineer reported the collapse.', withinPersonalKnowledge: false }],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors[0]).toMatch(/Section 115/);
      for (const f of HEARSAY_REQUIRED_FIELDS) expect(res.errors[0]).toContain(f);
    }
  });

  it('accepts a fully-disclosed hearsay fact and renders the s.115 disclosure inline', () => {
    const res = buildAffidavit({
      ...base,
      facts: [{
        text: 'the site engineer reported the collapse.',
        withinPersonalKnowledge: false,
        hearsay: {
          informant_name: 'Engr. Musa Danjuma',
          time_of_disclosure: '4 March 2026',
          place_of_disclosure: 'the project site, Jabi, Abuja',
          grounds_of_belief: 'he produced the site diary recording the collapse',
        },
      }],
    });
    if (!res.ok) throw new Error(res.errors.join('; '));
    expect(res.affidavit.paragraphs.some((p) => p.text.includes('Engr. Musa Danjuma'))).toBe(true);
    expect(res.affidavit.paragraphs.some((p) => p.source?.includes('s.115'))).toBe(true);
  });

  it('strips legal arguments, prayers and objections with recorded reasons', () => {
    const stripped = stripArgumentativeContent('I object to the application; in conclusion the court should grant the reliefs sought.');
    expect(stripped.stripped.map((s) => s.kind)).toContain('objection');
    expect(stripped.stripped.map((s) => s.kind)).toContain('conclusion');
    expect(stripped.stripped.map((s) => s.kind)).toContain('prayer');
    expect(stripped.cleaned).not.toMatch(/in conclusion|grant the reliefs|I object/i);

    const res = buildAffidavit({
      ...base,
      facts: [{ text: 'It is respectfully submitted that the court should dismiss the claim. The goods were delivered on 5 January 2026.', withinPersonalKnowledge: true }],
    });
    if (!res.ok) throw new Error(res.errors.join('; '));
    expect(res.affidavit.strippedContent.length).toBeGreaterThan(0);
    expect(res.affidavit.warnings.some((w) => w.kind === 'stripped')).toBe(true);
    expect(res.affidavit.paragraphs.some((p) => p.text.includes('goods were delivered'))).toBe(true);
  });

  it('adds the illiterate jurat and the s.119(5) alteration clause when flagged', () => {
    const res = buildAffidavit({
      ...base,
      facts: [{ text: 'the goods were delivered.', withinPersonalKnowledge: true }],
      deponent: { ...base.deponent, illiterate: true },
      readOverLanguage: 'Hausa',
      alteredAfterDrafting: true,
    });
    if (!res.ok) throw new Error(res.errors.join('; '));
    expect(res.affidavit.jurat.join('\n')).toMatch(/read over and interpreted/);
    expect(res.affidavit.jurat.join('\n')).toContain('Hausa');
    expect(res.affidavit.jurat.join('\n')).toContain(SEC119_5_ALTERATION_JURAT_CLAUSE);
    expect(res.affidavit.jurat.join('\n')).toContain('COMMISSIONER FOR OATHS');
  });

  it('warns when an illiterate deponent has no read-over language, and rejects empty affidavits', () => {
    const res = buildAffidavit({
      ...base,
      facts: [{ text: 'the goods were delivered.', withinPersonalKnowledge: true }],
      deponent: { ...base.deponent, blind: true },
    });
    if (!res.ok) throw new Error(res.errors.join('; '));
    expect(res.affidavit.warnings.some((w) => w.kind === 'jurat' && /blind/i.test(w.detail))).toBe(true);

    expect(buildAffidavit({ ...base, facts: [] }).ok).toBe(false);
  });
});

describe('ethics — the filing-readiness gate', () => {
  it('blocks on missing stamp & seal and NIN; advises on CPD shortfall', () => {
    const blocked = checkLawyerFilingCompliance({
      lawyerName: 'Bola Ade',
      hasStampAndSeal: false,
      hasNinOnFile: false,
      cpdHoursThisYear: 2,
    });
    expect(blocked.readyToFiling).toBe(false);
    expect(blocked.blockers.map((b) => b.rule)).toEqual(['NBA Stamp & Seal', 'NIN on file']);
    expect(blocked.advisories[0].detail).toMatch(/2 of the 5 CPD hours/);

    const ready = checkLawyerFilingCompliance({
      lawyerName: 'Bola Ade',
      hasStampAndSeal: true,
      hasNinOnFile: true,
      cpdHoursThisYear: 7,
    });
    expect(ready.readyToFiling).toBe(true);
    expect(ready.blockers).toHaveLength(0);
    expect(ready.advisories).toHaveLength(0);
  });
});
