/**
 * ROUND 49 (owner spec 2026-12-03) — Nigerian-legal-aware New Matter creation.
 *
 * Pins:
 *  • The nomenclature matrix (src/utils/matterNomenclature.ts) — party
 *    labels / Firm-Reps toggles / quick-add presets / placeholders per matter
 *    family (criminal ACJA/ACJL, civil, matrimonial/petition, application,
 *    appellate).
 *  • NO blind default court: MatterForm + SmartMatterModal start unselected
 *    ("-- Select Court --"), never a silent Federal High Court.
 *  • Criminal Firm Reps defaults to Defendants; Prosecution stays selectable.
 *  • Event → matter pre-fill: next adjourned / hearing date + party sides.
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

import {
  classifyMatterFamily,
  matterNomenclatureFor,
  firmRepresentingSide,
  CRIMINAL_PROSECUTION_PRESETS,
} from '../../src/utils/matterNomenclature';
import { matterPrefillFromEvent } from '../../src/utils/courtEventLabels';

describe('ROUND 49 — Nigerian legal nomenclature matrix (pure engine)', () => {
  it('classifies the five matter families from type / court / originating process', () => {
    expect(classifyMatterFamily('Criminal Defense', '')).toBe('criminal');
    // Magistrate Court is the classic criminal venue — still criminal.
    expect(classifyMatterFamily('Criminal Defense', 'Magistrate Court')).toBe('criminal');
    expect(classifyMatterFamily('Civil Litigation', '')).toBe('civil');
    expect(classifyMatterFamily('Family Law', '')).toBe('matrimonial');
    expect(classifyMatterFamily('Other', '', 'Originating Summons')).toBe('application');
    expect(classifyMatterFamily('Other', '', 'Notice of Appeal')).toBe('appellate');
    // A Charge Sheet implies criminal even under a generic type.
    expect(classifyMatterFamily('Other', '', 'Charge Sheet')).toBe('criminal');
    // Fundamental-rights / judicial-review applications.
    expect(classifyMatterFamily('Other', '', 'Originating Motion (Fundamental Rights)')).toBe('application');
  });

  it('does NOT mislabel a Writ of Summons as an application (old substring bug)', () => {
    // The legacy heuristic keyed on `includes('Summons')` — a Writ of Summons
    // civil matter wrongly showed Applicant/Respondent. Writ = civil.
    expect(classifyMatterFamily('Civil Litigation', '', 'Writ of Summons')).toBe('civil');
    const nomenclature = matterNomenclatureFor('Civil Litigation', '', 'Writ of Summons');
    expect(nomenclature.sideARole).toBe('Claimant');
    expect(nomenclature.sideBRole).toBe('Defendant');
  });

  it('criminal: Prosecution / Complainant vs Defendants, Firm Reps default Defendants, prosecution presets, Charge Sheet placeholder', () => {
    const n = matterNomenclatureFor('Criminal Defense', 'Magistrate Court');
    expect(n.family).toBe('criminal');
    expect(n.sideARole).toBe('Prosecution / Complainant');
    expect(n.sideBRole).toBe('Defendant');
    expect(n.sideAPlural).toBe('Prosecution / Complainant');
    expect(n.sideBPlural).toBe('Defendants');
    expect(n.defaultFirmReps).toBe('B'); // private firms defend
    expect(n.firmRepsOptions).toEqual(['Prosecution / Complainant', 'Defendant']);
    expect(n.firmRepsHint).toBe('Representing the defendant / accused');
    expect(n.originatingProcessPlaceholder).toContain('Charge Sheet / Information');
    expect(n.sideAPresets).toEqual([...CRIMINAL_PROSECUTION_PRESETS]);
    expect(n.sideAPresets).toContain('Commissioner of Police');
    expect(n.sideAPresets).toContain('State / Attorney-General');
    expect(n.sideAPresets).toContain('Federal Republic of Nigeria (FRN)');
    expect(n.sideAPresets).toContain('Private Complainant / Prosecutor');
    expect(n.isCriminal).toBe(true);
  });

  it('civil / matrimonial / application / appellate labels, toggles and placeholders', () => {
    const civil = matterNomenclatureFor('Civil Litigation', '');
    expect([civil.sideARole, civil.sideBRole]).toEqual(['Claimant', 'Defendant']);
    expect(civil.firmRepsOptions).toEqual(['Claimant', 'Defendant']);
    expect(civil.defaultFirmReps).toBe('A');
    expect(civil.originatingProcessPlaceholder).toContain('Writ of Summons');

    const family = matterNomenclatureFor('Family Law', '');
    expect([family.sideARole, family.sideBRole]).toEqual(['Petitioner', 'Respondent']);
    expect(family.firmRepsOptions).toEqual(['Petitioner', 'Respondent']);
    expect(family.originatingProcessPlaceholder).toContain('Petition');

    const application = matterNomenclatureFor('Other', '', 'Originating Summons');
    expect([application.sideARole, application.sideBRole]).toEqual(['Applicant', 'Respondent']);
    expect(application.originatingProcessPlaceholder).toContain('Originating Motion / Originating Summons');

    const appellate = matterNomenclatureFor('Other', '', 'Notice of Appeal');
    expect([appellate.sideARole, appellate.sideBRole]).toEqual(['Appellant', 'Respondent']);
    expect(appellate.originatingProcessPlaceholder).toContain('Notice of Appeal');
  });

  it('ROUND 57: a Court of Appeal / Supreme Court COURT value classifies the appellate family (court outranks the type)', () => {
    // Trial-level type names at an appellate court relabel to
    // Appellant / Respondent — Nigerian appellate nomenclature.
    expect(classifyMatterFamily('Civil Litigation', 'Court of Appeal')).toBe('appellate');
    expect(classifyMatterFamily('Criminal Defense', 'Supreme Court')).toBe('appellate');
    expect(classifyMatterFamily('Other', 'Supreme Court')).toBe('appellate');
    // ...and a criminal APPEAL is not relabelled Prosecution / Complainant.
    const criminalAppeal = matterNomenclatureFor('Criminal Defense', 'Court of Appeal');
    expect([criminalAppeal.sideARole, criminalAppeal.sideBRole]).toEqual(['Appellant', 'Respondent']);
    expect(criminalAppeal.firmRepsOptions).toEqual(['Appellant', 'Respondent']);
    // Trial courts stay in their trial families.
    expect(classifyMatterFamily('Criminal Defense', 'Magistrate Court')).toBe('criminal');
    expect(classifyMatterFamily('Civil Litigation', 'State High Court')).toBe('civil');
  });

  it('firmRepresentingSide maps stored roles onto the binary sides', () => {
    expect(firmRepresentingSide('Defendant')).toBe('B');
    expect(firmRepresentingSide('Respondent')).toBe('B');
    expect(firmRepresentingSide('Co-Defendant')).toBe('B');
    expect(firmRepresentingSide('Claimant')).toBe('A');
    expect(firmRepresentingSide('Prosecution / Complainant')).toBe('A');
    expect(firmRepresentingSide('Petitioner')).toBe('A');
    expect(firmRepresentingSide('Applicant')).toBe('A');
    expect(firmRepresentingSide('Appellant')).toBe('A');
    expect(firmRepresentingSide('')).toBe('A');
  });
});

describe('ROUND 49 — no blind court default (both matter forms)', () => {
  const matterForm = read('src/components/forms/MatterForm.tsx');
  const smart = read('src/components/forms/SmartMatterModal.tsx');

  it('MatterForm never pre-selects Federal High Court', () => {
    expect(matterForm).not.toContain("useState<string>(CourtType.FederalHighCourt)");
    expect(matterForm).toContain("const [court, setCourt] = useState<string>('')");
    expect(matterForm).toContain('<option value="">-- Select Court --</option>');
  });

  it('SmartMatterModal never pre-selects Federal High Court', () => {
    expect(smart).not.toContain("useState<string>(CourtType.FederalHighCourt)");
    expect(smart).toContain("const [court, setCourt]                       = useState<string>('')");
    expect(smart).toContain('-- Select Court --');
  });

  it('both forms wire the nomenclature matrix (labels, toggles, presets, placeholders)', () => {
    expect(matterForm).toContain('matterNomenclatureFor(matterType, court, originatingProcess)');
    expect(matterForm).toContain('firmRepresentingSide(storedRole)');
    expect(matterForm).toContain('firmRepresentingRole: representingSide === \'Defendant\' ? nomenclature.sideBRole : nomenclature.sideARole');
    // Criminal default: family default follows the nomenclature until touched.
    expect(matterForm).toContain("nomenclature.defaultFirmReps === 'B' ? 'Defendant' : 'Claimant'");
    expect(matterForm).toContain('setRepresentingTouched(true)');
    // Helper note + quick-add presets render.
    expect(matterForm).toContain('nomenclature.firmRepsHint');
    expect(matterForm).toContain('nomenclature.sideAPresets');
    // Placeholders are contextual, never the stale generic text.
    expect(matterForm).toContain('placeholder={nomenclature.courtRoomPlaceholder}');
    expect(matterForm).toContain('placeholder={nomenclature.originatingProcessPlaceholder}');
    // Prosecution labels survive an edit round-trip.
    expect(matterForm).toContain("'Prosecution / Complainant', 'Complainant', 'Prosecution']");
  });
});

describe('ROUND 49 — event → New Matter pre-fill', () => {
  it('matterPrefillFromEvent carries the hearing date and splits parties per side', () => {
    const prefill = matterPrefillFromEvent({
      id: 'event-1',
      title: 'Adjourned — Chinedu and Sons v. Metal Ltd — Hearing',
      type: 'Court Hearing',
      date: '2026-12-04T09:00:00.000Z',
      court: 'Lagos High Court',
      judicialDivision: 'Ikeja',
      description: 'Matter came up; adjourned.',
    });
    expect(prefill.nextAdjournedDate).toBe('2026-12-04');
    expect(prefill.court).toBe('Lagos High Court');
    // Adversarial caption: left side seeds the initiating side, right the responding.
    expect(prefill.claimantNames).toContain('Chinedu and Sons');
    expect(prefill.defendantNames).toContain('Metal Ltd');
  });

  it('arraignment-style criminal titles put the accused on the Defendants side', () => {
    const prefill = matterPrefillFromEvent({
      id: 'event-2',
      title: 'Arraignment of Femi Owolabi and Rashid',
      type: 'Court Hearing',
      date: '2026-12-01T09:00:00.000Z',
    });
    expect(prefill.matterType).toBe('Criminal Defense');
    expect(prefill.nextAdjournedDate).toBe('2026-12-01');
    expect(prefill.defendantNames).toEqual(['Femi Owolabi', 'Rashid']);
    expect(prefill.claimantNames).toBeUndefined();
  });

  it('MatterForm consumes the new prefill keys from initialContext', () => {
    const matterForm = read('src/components/forms/MatterForm.tsx');
    expect(matterForm).toContain('setNextAdjournedDate(context.nextAdjournedDate)');
    expect(matterForm).toContain('setClaimants(context.claimantNames.filter(Boolean).map((n: string)');
    expect(matterForm).toContain('setDefendants(context.defendantNames.filter(Boolean).map((n: string)');
  });

  it('both modal layers pass the prefill through to the form', () => {
    const modalLayer = read('src/overlays/layers/ModalLayer.tsx');
    const docked = read('src/components/modals/DockedModal.tsx');
    for (const src of [modalLayer, docked]) {
      expect(src).toContain('nextAdjournedDate: prefill.nextAdjournedDate');
      expect(src).toContain('claimantNames: prefill.claimantNames');
      expect(src).toContain('defendantNames: prefill.defendantNames');
    }
  });
});
