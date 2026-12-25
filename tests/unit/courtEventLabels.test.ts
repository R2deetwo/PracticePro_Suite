/**
 * courtEventLabels.test.ts — the deterministic presentation layer for the
 * Vox provenance round (owner spec 2026-12-03, Nigerian courtroom hardening).
 *
 * Pins the four hardening asks at the deterministic layer:
 *   1. Matter-anchored event titles — never "Adjourned — …".
 *   2. ONE canonical "Court Hearing" label — "Court"/"COURT" aliases can
 *      never render beside "COURT HEARING".
 *   3. The readable adjourned-date line — "Matter adjourned to Friday,
 *      4 December 2026".
 *   4. The Create Matter prefill from an unlinked court event.
 */
import { describe, it, expect } from 'vitest';
import {
  CANONICAL_COURT_TYPE,
  canonicalEventTypeName,
  clientNamesFromEventTitle,
  courtModeEligibility,
  isCourtTypeName,
  matterAdjournedLine,
  matterAnchoredCourtTitle,
  matterPrefillFromEvent,
  proceedingFromEventTitle,
  stripAttributionClauses,
} from '../../src/utils/courtEventLabels';

const firmTypes = (names: string[]) => names.map((name) => ({ name }));

describe('canonicalEventTypeName — one COURT HEARING label everywhere', () => {
  it('returns the exact firm type untouched for non-court types', () => {
    expect(canonicalEventTypeName('Meeting', firmTypes(['Meeting', 'Deadline']))).toBe('Meeting');
  });

  it('maps a legacy bare "Court" row to the firm\'s "Court Hearing" type', () => {
    const types = firmTypes(['Court Hearing', 'Meeting', 'Deadline', 'Court']);
    expect(canonicalEventTypeName('Court', types)).toBe('Court Hearing');
    expect(canonicalEventTypeName('court', types)).toBe('Court Hearing');
  });

  it('maps court aliases ("Hearing", "Trial", "Arraignment") to "Court Hearing" when the firm has it', () => {
    const types = firmTypes(['Meeting', 'Court Hearing', 'Deadline']);
    expect(canonicalEventTypeName('Hearing', types)).toBe('Court Hearing');
    expect(canonicalEventTypeName('Trial', types)).toBe('Court Hearing');
    expect(canonicalEventTypeName('Arraignment', types)).toBe('Court Hearing');
    expect(canonicalEventTypeName('Court Session', types)).toBe('Court Hearing');
  });

  it('keeps a firm\'s own exact "Court Hearing" spelling (case-normalised)', () => {
    const types = firmTypes(['court hearing', 'Meeting']);
    expect(canonicalEventTypeName('Court Hearing', types)).toBe('court hearing');
  });

  it('leaves a court alias as-is when the firm has no "Court Hearing" type', () => {
    const types = firmTypes(['Meeting', 'Deadline']);
    expect(canonicalEventTypeName('Court', types)).toBe('Court');
    expect(canonicalEventTypeName('Hearing', types)).toBe('Hearing');
  });

  it('never invents a type for empty input', () => {
    expect(canonicalEventTypeName('', firmTypes(['Meeting']))).toBe('');
    expect(canonicalEventTypeName(undefined, firmTypes(['Meeting']))).toBe('');
  });
});

describe('isCourtTypeName', () => {
  it('recognises the courtroom aliases', () => {
    for (const t of ['Court', 'court event', 'HEARING', 'Trial', 'arraignment', 'Adjournment']) {
      expect(isCourtTypeName(t)).toBe(true);
    }
  });

  it('rejects non-court types', () => {
    expect(isCourtTypeName('Meeting')).toBe(false);
    expect(isCourtTypeName('Deadline')).toBe(false);
    expect(isCourtTypeName('')).toBe(false);
  });
});

describe('courtModeEligibility', () => {
  it('marks court appearances (type or title) eligible', () => {
    expect(courtModeEligibility('Court Hearing', 'Femi Owolabi & Rashid — Arraignment')).toBe(true);
    expect(courtModeEligibility('Mention', 'Case mention')).toBe(true);
    expect(courtModeEligibility('Event', 'Adjourned hearing on the motion')).toBe(true);
  });

  it('marks non-court events ineligible', () => {
    expect(courtModeEligibility('Meeting', 'Client strategy meeting')).toBe(false);
    expect(courtModeEligibility('Deadline', 'Filing deadline')).toBe(false);
  });
});

describe('matterAdjournedLine — the readable adjourned-date line', () => {
  it('renders "Matter adjourned to Friday, 4 December 2026"', () => {
    expect(matterAdjournedLine('2026-12-04')).toBe('Matter adjourned to Friday, 4 December 2026');
  });

  it('renders the day-of-week for the Tuesday arraignment date from the owner screenshots', () => {
    expect(matterAdjournedLine('2026-12-01')).toBe('Matter adjourned to Tuesday, 1 December 2026');
  });

  it('appends the spoken clock time in 12-hour form', () => {
    expect(matterAdjournedLine('2026-12-04', '09:00')).toBe(
      'Matter adjourned to Friday, 4 December 2026 at 9:00 AM'
    );
    expect(matterAdjournedLine('2026-12-04', '14:30')).toBe(
      'Matter adjourned to Friday, 4 December 2026 at 2:30 PM'
    );
  });

  it('returns empty for unparseable input', () => {
    expect(matterAdjournedLine('')).toBe('');
    expect(matterAdjournedLine('next week')).toBe('');
    expect(matterAdjournedLine('2026-13-45')).toBe('');
  });
});

describe('stripAttributionClauses', () => {
  it('removes "(represented by us)" and named-counsel parentheticals', () => {
    expect(
      stripAttributionClauses('Defendants (represented by us), other side (represented by Mark Johnson)')
    ).toBe('Defendants, other side');
  });

  it('leaves non-attribution parentheticals alone', () => {
    expect(stripAttributionClauses('Chukwu (claimant) v. Zenith Bank (defendant)')).toBe(
      'Chukwu (claimant) v. Zenith Bank (defendant)'
    );
  });
});

describe('matterAnchoredCourtTitle — [Matter] — [Proceeding] titles', () => {
  it('builds the party-anchored title the owner asked for', () => {
    expect(matterAnchoredCourtTitle('Femi Owolabi & Rashid', 'Arraignment')).toBe(
      'Femi Owolabi & Rashid — Arraignment'
    );
    expect(matterAnchoredCourtTitle('Mrs. Tunde Adeyemi', 'Motion')).toBe('Mrs. Tunde Adeyemi — Motion');
  });

  it('strips attribution parentheticals from the matter label', () => {
    expect(matterAnchoredCourtTitle('Defendants (represented by us)', 'Adjourned Hearing')).toBe(
      'Defendants — Adjourned Hearing'
    );
  });

  it('degrades to the single available part', () => {
    expect(matterAnchoredCourtTitle(null, 'Arraignment')).toBe('Arraignment');
    expect(matterAnchoredCourtTitle('Okafor v. Zenith', null)).toBe('Okafor v. Zenith');
    expect(matterAnchoredCourtTitle(null, null)).toBeNull();
  });
});

describe('clientNamesFromEventTitle — party extraction from legacy titles', () => {
  it('extracts the parties from "Arraignment of <names>"', () => {
    expect(clientNamesFromEventTitle('Arraignment of Femi Owolabi and Rashid')).toBe(
      'Femi Owolabi and Rashid'
    );
  });

  it('extracts from "Hearing of X" and "Trial of X"', () => {
    expect(clientNamesFromEventTitle('Hearing of Chukwu v. Zenith Bank')).toBe('Chukwu v. Zenith Bank');
    expect(clientNamesFromEventTitle('Trial of Mrs. Tunde Adeyemi')).toBe('Mrs. Tunde Adeyemi');
  });

  it('takes the party side of an "Adjourned — X" legacy title, "represented by" attribution stripped', () => {
    expect(
      clientNamesFromEventTitle('Adjourned — Defendants (represented by us), other side (Mark Johnson)')
    ).toBe('Defendants, other side (Mark Johnson)');
  });

  it('takes the party fragment of a matter-anchored "X — Proceeding" title', () => {
    expect(clientNamesFromEventTitle('Femi Owolabi & Rashid — Arraignment')).toBe('Femi Owolabi & Rashid');
  });

  it('returns null for empty input', () => {
    expect(clientNamesFromEventTitle('')).toBeNull();
    expect(clientNamesFromEventTitle(null)).toBeNull();
  });
});

describe('proceedingFromEventTitle', () => {
  it('reads the proceeding noun off a legacy prefix title', () => {
    expect(proceedingFromEventTitle('Arraignment of Femi Owolabi and Rashid')).toBe('Arraignment');
    expect(proceedingFromEventTitle('Hearing of Chukwu v. Zenith Bank')).toBe('Hearing');
    expect(proceedingFromEventTitle('Ruling on the motion in Okafor')).toBe('Ruling');
  });

  it('returns null when there is no proceeding prefix', () => {
    expect(proceedingFromEventTitle('Femi Owolabi & Rashid — Arraignment')).toBeNull();
    expect(proceedingFromEventTitle('Client strategy meeting')).toBeNull();
  });
});

describe('matterPrefillFromEvent — one-click Create Matter prefill', () => {
  const arraignmentEvent = {
    id: 'evt_arr_1',
    title: 'Arraignment of Femi Owolabi and Rashid',
    description: 'Client Femi Owolabi and Rashid were arraigned; both pleaded not guilty.',
    type: 'Court Hearing',
    date: '2026-12-01',
    court: null,
    judicialDivision: null,
    rawTranscript:
      'We are in court, the clients Femi Owolabi and Rashid were arraigned today, they both pleaded not guilty',
  };

  it('builds a party-anchored matter title with the proceeding', () => {
    const prefill = matterPrefillFromEvent(arraignmentEvent);
    expect(prefill.title).toBe('Femi Owolabi and Rashid — Arraignment');
    expect(prefill.linkBackToEventId).toBe('evt_arr_1');
    expect(prefill.sourceEventTitle).toBe('Arraignment of Femi Owolabi and Rashid');
  });

  it('classifies an arraignment as Criminal Defence and carries the parties as the client', () => {
    const prefill = matterPrefillFromEvent(arraignmentEvent);
    expect(prefill.matterType).toBe('Criminal Defense');
    expect(prefill.newClientName).toBe('Femi Owolabi and Rashid');
  });

  it('carries the event notes and the Vox transcript reference', () => {
    const prefill = matterPrefillFromEvent(arraignmentEvent);
    expect(prefill.description).toContain('Client Femi Owolabi and Rashid were arraigned');
    expect(prefill.description).toContain('Source: calendar event "Arraignment of Femi Owolabi and Rashid" (Tuesday, 1 December 2026)');
    expect(prefill.description).toContain('Vox transcript:');
    expect(prefill.description).toContain('they both pleaded not guilty');
  });

  it('classifies claimant/suit language as Civil Litigation', () => {
    const prefill = matterPrefillFromEvent({
      id: 'evt_2',
      title: 'Hearing of Chukwu v. Zenith Bank',
      description: '',
      type: 'Court Hearing',
      date: '2026-12-10',
      court: 'Federal High Court, Lagos',
      judicialDivision: 'Lagos Division',
      rawTranscript: null,
    });
    expect(prefill.matterType).toBe('Civil Litigation');
    expect(prefill.court).toBe('Federal High Court, Lagos');
    expect(prefill.judicialDivision).toBe('Lagos Division');
    expect(prefill.newClientName).toBe('Chukwu v. Zenith Bank');
    expect(prefill.description).not.toContain('Vox transcript:');
  });

  it('falls back to the event title as the matter title when nothing parses', () => {
    const prefill = matterPrefillFromEvent({
      id: 'evt_3',
      title: 'Chambers administration review',
      description: '',
      type: 'Meeting',
      date: '2026-12-02',
      court: null,
      judicialDivision: null,
      rawTranscript: null,
    });
    expect(prefill.title).toBe('Chambers administration review');
    expect(prefill.matterType).toBeUndefined();
  });

  it('keeps the canonical court type constant exported for the badge layer', () => {
    expect(CANONICAL_COURT_TYPE).toBe('Court Hearing');
  });
});
