/**
 * ROUND 57 (owner spec 2026-12-09, appeals chunk) — the multi-tier Nigerian
 * appeal-chain engine (src/utils/matterAppeals.ts).
 *
 * Pins:
 *  • Multi-tier linking: High Court → Court of Appeal → Supreme Court chains
 *    resolve root→leaf, for a middle matter AND for the origin.
 *  • Each appellate matter keeps its OWN Appeal No; who-appealed options
 *    (our side vs opposing party vs cross-appeal) and postures
 *    (final vs interlocutory) label correctly.
 *  • Appellate nomenclature: party roles relabel to Appellant / Respondent
 *    mirroring who appealed; the firm's prefilled capacity flips to
 *    Respondent when the OPPOSING party appealed.
 *  • buildAppellateMatterDraft: inheritance (client, parties, billing,
 *    roster), its own Appeal No, the parent link, and firmRepresentingRole.
 *  • isOnAppeal derives from the live chain (never drifts from reality).
 */
import { describe, expect, it } from 'vitest';
import { BillingModel, CourtType, Matter, MatterStatus, MatterType } from '../../src/types';
import {
  APPEAL_TYPE_OPTIONS,
  APPEAL_WHO_OPTIONS,
  appealChainOf,
  appealTierLabel,
  appealTypeLabel,
  appealWhoLabel,
  appellateChildren,
  appellateParties,
  appellateRoleForWho,
  buildAppellateMatterDraft,
  isAppellateCourt,
  isAppellateMatter,
  isOnAppeal,
} from '../../src/utils/matterAppeals';

const makeMatter = (overrides: Partial<Matter> = {}): Matter => ({
  id: 'm-1',
  firmId: 'firm-1',
  referenceNumber: 'REF-1',
  title: 'Okafor v Bank Ltd',
  type: MatterType.CivilLitigation,
  clientId: 'client-1',
  court: 'State High Court',
  judicialDivision: 'Lagos',
  stage: 'Hearing',
  stageLastUpdated: '2026-01-01',
  createdAt: '2026-01-01',
  hourlyRate: 0,
  billingModel: BillingModel.Hourly,
  status: MatterStatus.Active,
  assignedUsers: ['u-1'],
  parties: [
    { id: 'p-1', name: 'Chidi Okafor', role: 'Claimant' },
    { id: 'p-2', name: 'Bank Ltd', role: 'Defendant' },
  ],
  ...overrides,
});

describe('ROUND 57 — appellate courts and matter classification', () => {
  it('recognises the appellate rungs (Court of Appeal, Supreme Court) — and only those', () => {
    expect(isAppellateCourt(CourtType.CourtOfAppeal)).toBe(true);
    expect(isAppellateCourt(CourtType.SupremeCourt)).toBe(true);
    expect(isAppellateCourt('court of appeal')).toBe(true); // case-insensitive
    expect(isAppellateCourt(CourtType.StateHighCourt)).toBe(false);
    expect(isAppellateCourt(CourtType.FederalHighCourt)).toBe(false);
    expect(isAppellateCourt(CourtType.MagistrateCourt)).toBe(false);
    expect(isAppellateCourt('')).toBe(false);
  });

  it('an appellate matter is one at an appellate court, with an Appeal No, or linked to an origin', () => {
    expect(isAppellateMatter(makeMatter({ court: CourtType.CourtOfAppeal }))).toBe(true);
    expect(isAppellateMatter(makeMatter({ appealNumber: 'CA/L/123/2026' }))).toBe(true);
    expect(isAppellateMatter(makeMatter({ parentMatterId: 'm-origin' }))).toBe(true);
    expect(isAppellateMatter(makeMatter())).toBe(false);
    expect(isAppellateMatter(null)).toBe(false);
  });
});

describe('ROUND 57 — multi-tier appeal chains', () => {
  it('resolves High Court → Court of Appeal → Supreme Court from the ORIGIN (root→leaf order)', () => {
    const origin = makeMatter({ id: 'hc', court: 'State High Court' });
    const appeal = makeMatter({
      id: 'ca',
      title: 'Appeal — Okafor v Bank Ltd',
      court: CourtType.CourtOfAppeal,
      appealNumber: 'CA/L/123/2026',
      parentMatterId: 'hc',
    });
    const supreme = makeMatter({
      id: 'sc',
      title: 'Appeal — Okafor v Bank Ltd (SC)',
      court: CourtType.SupremeCourt,
      appealNumber: 'SC/91/2027',
      parentMatterId: 'ca',
    });
    const chain = appealChainOf(origin, [origin, appeal, supreme]);
    expect(chain.map((m) => m.id)).toEqual(['hc', 'ca', 'sc']);
    expect(chain.map((m) => m.court)).toEqual(['State High Court', 'Court of Appeal', 'Supreme Court']);
  });

  it('resolves the same chain from a MIDDLE matter — parent up, child down', () => {
    const origin = makeMatter({ id: 'hc', court: 'State High Court' });
    const appeal = makeMatter({ id: 'ca', court: CourtType.CourtOfAppeal, parentMatterId: 'hc' });
    const supreme = makeMatter({ id: 'sc', court: CourtType.SupremeCourt, parentMatterId: 'ca' });
    const chain = appealChainOf(appeal, [origin, appeal, supreme]);
    expect(chain.map((m) => m.id)).toEqual(['hc', 'ca', 'sc']);
    // And from the leaf.
    expect(appealChainOf(supreme, [origin, appeal, supreme]).map((m) => m.id)).toEqual(['hc', 'ca', 'sc']);
  });

  it('a standalone matter has no chain; children resolve through appellateChildren', () => {
    const solo = makeMatter({ id: 'solo' });
    expect(appealChainOf(solo, [solo])).toEqual([]);
    const origin = makeMatter({ id: 'hc' });
    const ca = makeMatter({ id: 'ca', parentMatterId: 'hc', court: CourtType.CourtOfAppeal });
    const sc = makeMatter({ id: 'sc', parentMatterId: 'hc', court: CourtType.SupremeCourt });
    expect(appellateChildren(origin, [origin, ca, sc]).map((m) => m.id)).toEqual(['ca', 'sc']);
  });

  it('isOnAppeal derives from the LIVE chain (a linked child beats a stale false flag)', () => {
    const origin = makeMatter({ id: 'hc', onAppeal: false });
    const ca = makeMatter({ id: 'ca', parentMatterId: 'hc', court: CourtType.CourtOfAppeal });
    expect(isOnAppeal(origin, [origin, ca])).toBe(true);
    expect(isOnAppeal(makeMatter({ id: 'x', onAppeal: true }), [])).toBe(true); // declared only
    expect(isOnAppeal(makeMatter({ id: 'y' }), [])).toBe(false);
  });

  it('tier labels name the appellate rung and mark the originating matter', () => {
    expect(appealTierLabel(makeMatter({ court: CourtType.CourtOfAppeal }))).toBe('Court of Appeal');
    expect(appealTierLabel(makeMatter({ court: CourtType.SupremeCourt }))).toBe('Supreme Court');
    expect(appealTierLabel(makeMatter({ court: 'State High Court' }))).toBe('State High Court (originating)');
    expect(appealTierLabel(makeMatter({ court: '' }))).toBe('Originating matter');
  });
});

describe('ROUND 57 — who appealed, postures and Appellant/Respondent nomenclature', () => {
  it('offers our side vs opposing party vs cross-appeal, and final vs interlocutory', () => {
    expect(APPEAL_WHO_OPTIONS.map((o) => o.value)).toEqual(['client', 'opposing', 'cross']);
    expect(APPEAL_TYPE_OPTIONS.map((o) => o.value)).toEqual(['final', 'interlocutory']);
    expect(appealWhoLabel('client')).toContain("client's side");
    expect(appealWhoLabel('opposing')).toContain('Opposing party');
    expect(appealWhoLabel('cross')).toContain('Cross-appeal');
    expect(appealWhoLabel('nonsense')).toBe('');
    expect(appealTypeLabel('final')).toBe('Final appeal');
    expect(appealTypeLabel('interlocutory')).toBe('Interlocutory appeal');
    expect(appealTypeLabel('')).toBe('');
  });

  it('the firm is Respondent when the OPPOSING party appealed; Appellant otherwise (incl. cross)', () => {
    expect(appellateRoleForWho('opposing')).toBe('Respondent');
    expect(appellateRoleForWho('client')).toBe('Appellant');
    expect(appellateRoleForWho('cross')).toBe('Appellant');
    expect(appellateRoleForWho('')).toBe('Appellant');
  });

  it('appellateParties relabels trial roles to Appellant/Respondent mirroring who appealed', () => {
    const trialParties = [
      { id: 'p-1', name: 'Chidi Okafor', role: 'Claimant' },
      { id: 'p-2', name: 'Bank Ltd', role: 'Defendant' },
    ];
    // Our side (the Claimant's counsel) appealed: Claimant → Appellant.
    const ours = appellateParties(trialParties, 'client');
    expect(ours.map((p) => p.role)).toEqual(['Appellant', 'Respondent']);
    expect(ours.map((p) => p.name)).toEqual(['Chidi Okafor', 'Bank Ltd']);
    // Opposing party (the Defendant) appealed: labels invert — our client is Respondent.
    const theirs = appellateParties(trialParties, 'opposing');
    expect(theirs.map((p) => p.role)).toEqual(['Respondent', 'Appellant']);
    // Matrimonial / petition families relabel too (Petitioner side).
    const petition = appellateParties(
      [
        { id: 'q-1', name: 'Ada Nwosu', role: 'Petitioner' },
        { id: 'q-2', name: 'Emeka Nwosu', role: 'Respondent' },
      ],
      'client',
    );
    expect(petition.map((p) => p.role)).toEqual(['Appellant', 'Respondent']);
  });
});

describe('ROUND 57 — buildAppellateMatterDraft (create-the-appeal payload)', () => {
  it('inherits client/parties/billing/roster, carries its OWN Appeal No, links the parent, relabels parties', () => {
    const origin = makeMatter({
      id: 'hc',
      title: 'Okafor v Bank Ltd',
      opposingCounsel: 'Bola & Co',
      parties: [
        { id: 'p-1', name: 'Chidi Okafor', role: 'Claimant' },
        { id: 'p-2', name: 'Bank Ltd', role: 'Defendant' },
      ],
    });
    const draft = buildAppellateMatterDraft(origin, {
      court: CourtType.CourtOfAppeal,
      appealNumber: ' CA/L/123/2026 ',
      appealType: 'interlocutory',
      whoAppealed: 'client',
      id: 'matter_new-appeal',
    }) as Matter;

    expect(draft.title).toBe('Appeal — Okafor v Bank Ltd');
    expect(draft.court).toBe(CourtType.CourtOfAppeal);
    expect(draft.appealNumber).toBe('CA/L/123/2026'); // trimmed
    expect(draft.appealType).toBe('interlocutory');
    expect(draft.whoAppealed).toBe('client');
    expect(draft.parentMatterId).toBe('hc');
    expect(draft.clientId).toBe(origin.clientId);
    expect(draft.type).toBe(origin.type);
    expect(draft.opposingCounsel).toBe('Bola & Co');
    expect(draft.hourlyRate).toBe(origin.hourlyRate);
    expect(draft.assignedUsers).toEqual(['u-1']);
    expect(draft.status).toBe(MatterStatus.Active);
    // The appellate file carries its OWN number; the suit number stays on
    // the originating matter.
    expect(draft.suitNumber).toBe('');
    // Parties relabelled to appellate nomenclature, names preserved.
    expect(draft.parties?.map((p) => `${p.name}:${p.role}`)).toEqual([
      'Chidi Okafor:Appellant',
      'Bank Ltd:Respondent',
    ]);
    // Firm capacity prefilled from who-appealed — our side appealed → Appellant.
    expect(draft.specialtyData?.firmRepresentingRole).toBe('Appellant');
    expect(draft.onAppeal).toBeFalsy();
  });

  it('prefills Respondent capacity when the OPPOSING party appealed', () => {
    const origin = makeMatter({ id: 'hc' });
    const draft = buildAppellateMatterDraft(origin, {
      court: CourtType.SupremeCourt,
      whoAppealed: 'opposing',
    }) as Matter;
    expect(draft.specialtyData?.firmRepresentingRole).toBe('Respondent');
    expect(draft.parties?.map((p) => p.role)).toEqual(['Respondent', 'Appellant']);
  });
});
