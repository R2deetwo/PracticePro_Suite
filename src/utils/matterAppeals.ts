/**
 * ─── Nigerian Multi-Tier Appeals Model (ROUND 57, owner spec 2026-12-09) ───
 *
 * Appeals in Nigerian practice run UP the court ladder — e.g. a Magistrate
 * Court / State High Court / Federal High Court judgment can be appealed to
 * the COURT OF APPEAL, and a Court of Appeal judgment to the SUPREME COURT.
 * Each appellate step is its OWN MATTER (its own file, roster and fees) that
 * carries:
 *
 *  • appealNumber  — that appellate court's own number (e.g. CA/L/…, SC/…)
 *  • appealType    — 'final' | 'interlocutory' (posture of the appeal)
 *  • whoAppealed   — 'client' (our side appealed) | 'opposing' (the other
 *                    side appealed) | 'cross' (cross-appeal, both sides)
 *  • parentMatterId — the ORIGINATING matter id, linking the chain
 *  • onAppeal      — the ORIGINATING matter's "gone on appeal" marker
 *                    (the display state is always DERIVED from the linked
 *                    appellate matters, so it can never drift from reality)
 *
 * Party nomenclature on an appellate matter is Appellant / Respondent
 * (handled by the ROUND 49 nomenclature matrix — a Court of Appeal /
 * Supreme Court court value now classifies the matter as the appellate
 * family), replacing the trial-level Claimant / Defendant labels.
 *
 * NOTE (AGENTS.md rule 2): labels and document names only — no statutory
 * periods or rule numbers are invented here.
 *
 * Pure module: no React, no Convex imports — fully unit-testable.
 */
import { BillingModel, CourtType, MatterStatus } from '../types';
import type { LitigationParty, Matter } from '../types';

/** The appellate rungs of the Nigerian court ladder (display names). */
export const APPELLATE_COURTS: readonly string[] = [
  CourtType.CourtOfAppeal,
  CourtType.SupremeCourt,
];

/** True when the court value is an appellate court (Court of Appeal / Supreme Court). */
export function isAppellateCourt(court?: string | null): boolean {
  const value = (court || '').trim().toLowerCase();
  return value === 'court of appeal' || value === 'supreme court';
}

/** True when THIS matter is itself an appellate matter (an appeal file). */
export function isAppellateMatter(matter?: Matter | null): boolean {
  if (!matter) return false;
  return (
    isAppellateCourt(matter.court) ||
    Boolean((matter.appealNumber || '').trim()) ||
    Boolean((matter.parentMatterId || '').trim())
  );
}

/** The appellate matters CREATED FROM a matter (its children in the chain). */
export function appellateChildren(matter: Matter, matters: readonly Matter[]): Matter[] {
  return matters.filter((candidate) => candidate.parentMatterId === matter.id);
}

/** True when a matter has gone on appeal: the marker flag OR a live child. */
export function isOnAppeal(matter: Matter, matters: readonly Matter[]): boolean {
  if (appellateChildren(matter, matters).length > 0) return true;
  return matter.onAppeal === true;
}

/**
 * The chain a matter belongs to, ordered ROOT → LEAF (e.g. High Court →
 * Court of Appeal → Supreme Court). Includes the matter itself. Multi-tier:
 * each link is one appeal step. Returns [] when the matter stands alone.
 */
export function appealChainOf(matter: Matter, matters: readonly Matter[]): Matter[] {
  const byId = new Map(matters.map((candidate) => [candidate.id, candidate]));
  // Walk up to the originating (root) matter.
  const chain: Matter[] = [matter];
  const seen = new Set<string>([matter.id]);
  let cursor = matter;
  while (cursor.parentMatterId && !seen.has(cursor.parentMatterId)) {
    const parent = byId.get(cursor.parentMatterId);
    if (!parent) break;
    seen.add(parent.id);
    chain.unshift(parent);
    cursor = parent;
  }
  // Walk down: repeatedly attach children (deepest chains included).
  let current = matter;
  while (true) {
    const children = matters.filter(
      (candidate) => candidate.parentMatterId === current.id && !seen.has(candidate.id),
    );
    if (children.length === 0) break;
    // Deterministic order: prefer the appellate court ladder, then title.
    const next = children.slice().sort((left, right) => {
      const leftRung = APPELLATE_COURTS.indexOf(left.court || '');
      const rightRung = APPELLATE_COURTS.indexOf(right.court || '');
      if (leftRung !== rightRung) return rightRung - leftRung;
      return left.title.localeCompare(right.title);
    })[0];
    seen.add(next.id);
    chain.push(next);
    current = next;
  }
  return chain.length > 1 ? chain : [];
}

/** Short tier/badge label for a matter inside an appeal chain. */
export function appealTierLabel(matter: Matter): string {
  if (isAppellateCourt(matter.court)) return matter.court as string;
  if (matter.court && matter.court.trim()) return `${matter.court} (originating)`;
  return 'Originating matter';
}

/**
 * UI polish round (owner spec): the CLEAN chip tier for the Linked-Matters
 * pills — 'High Court' · 'Court of Appeal' · 'Supreme Court'. No
 * '(originating)' suffix, no 'State ' prefix, no casing gymnastics: the
 * pill names the COURT RUNG only, the matter's identity rides the
 * identifier (appealChipIdentifier) and the full title lives on the chip's
 * tooltip — the pill never repeats the matter title.
 */
export function appealChipTier(matter: Matter): string {
  if (isAppellateCourt(matter.court)) return String(matter.court || '').trim();
  const court = String(matter.court || '').trim();
  if (!court) return 'Originating matter';
  // 'State High Court' (and its Commercial Division) reads as 'High Court'.
  if (/^State High Court\b/i.test(court)) return 'High Court';
  return court;
}

/**
 * The chip's identifier: the appellate matter's own Appeal No, the
 * trial-level matter's Suit No — whichever the matter actually carries
 * (an appellate matter's suit number is born blank by construction).
 */
export function appealChipIdentifier(matter: Matter): string {
  const appealNumber = String(matter.appealNumber || '').trim();
  if (appealNumber) return appealNumber;
  return String(matter.suitNumber || '').trim();
}

/**
 * Owner polish round (2026-12-16): the SHORT rung abbreviation for the
 * compact appeal toggle pill — 'CA' (Court of Appeal), 'SC' (Supreme
 * Court), 'HC' (High Court). Any other court value passes through whole
 * (it would not fit an abbreviation anyway).
 */
export function appealTierShort(matter: Matter): string {
  const tier = appealChipTier(matter);
  if (/court of appeal/i.test(tier)) return 'CA';
  if (/supreme court/i.test(tier)) return 'SC';
  // EXACT "High Court" only — "Federal High Court" and other named courts
  // keep their own name (an abbreviation would mangle them).
  if (/^high court$/i.test(tier)) return 'HC';
  return tier;
}

// ─── Who appealed / appeal type (Nigerian appellate posture) ────────────────

export type AppealWho = 'client' | 'opposing' | 'cross';
export type AppealTypeKind = 'final' | 'interlocutory';

export const APPEAL_WHO_OPTIONS: readonly { value: AppealWho; label: string }[] = [
  { value: 'client', label: "Our client's side appealed" },
  { value: 'opposing', label: 'Opposing party appealed' },
  { value: 'cross', label: 'Cross-appeal (both sides)' },
];

export const APPEAL_TYPE_OPTIONS: readonly { value: AppealTypeKind; label: string }[] = [
  { value: 'final', label: 'Final appeal' },
  { value: 'interlocutory', label: 'Interlocutory appeal' },
];

export function appealWhoLabel(value?: string | null): string {
  const match = APPEAL_WHO_OPTIONS.find((option) => option.value === value);
  return match ? match.label : '';
}

export function appealTypeLabel(value?: string | null): string {
  const match = APPEAL_TYPE_OPTIONS.find((option) => option.value === value);
  return match ? match.label : '';
}

/**
 * The firm's party label on the appellate matter implied by who appealed:
 * when the OPPOSING party appealed they are the Appellant and our client is
 * the RESPONDENT; when our side (or a cross-appeal) appealed our client is
 * the APPELLANT. Used to prefill specialtyData.firmRepresentingRole on a
 * newly created appellate matter — always editable afterwards.
 */
export function appellateRoleForWho(whoAppealed?: string | null): 'Appellant' | 'Respondent' {
  return whoAppealed === 'opposing' ? 'Respondent' : 'Appellant';
}

/**
 * Remap an originating matter's party list onto appellate nomenclature:
 * the initiating side (Claimant/Plaintiff/Petitioner/Applicant/Prosecution…)
 * becomes APPELLANT when OUR side appealed, RESPONDENT otherwise; the
 * responding side gets the opposite label. Names, capacities and links are
 * preserved — only the role labels change.
 */
export function appellateParties(
  parties: readonly LitigationParty[] | undefined,
  whoAppealed?: string | null,
): LitigationParty[] {
  const list = (parties || []).filter((party) => (party.name || '').trim());
  const initiating = new Set([
    'Claimant',
    'Plaintiff',
    'Petitioner',
    'Applicant',
    'Appellant',
    'Complainant',
    'Prosecution',
    'Prosecution / Complainant',
  ]);
  const ourSideIsAppellant = appellateRoleForWho(whoAppealed) === 'Appellant';
  return list.map((party) => {
    const partyIsInitiating = initiating.has(party.role);
    // Who appealed flips which side is the Appellant; when our side appealed,
    // the initiating trial side is our Appellant (the common case) and when
    // the opposing side appealed the labels invert to mirror the posture.
    const isAppellant = ourSideIsAppellant ? partyIsInitiating : !partyIsInitiating;
    return { ...party, role: isAppellant ? 'Appellant' : 'Respondent' };
  });
}

/**
 * Build the draft record for a NEW appellate matter created from an
 * originating matter via the "Gone on Appeal" control. Deterministic — no
 * LLM, no invented legal specifics: everything is inherited or user-typed.
 */
export function buildAppellateMatterDraft(
  parent: Matter,
  fields: {
    court: string;
    appealNumber?: string;
    appealType?: string;
    whoAppealed?: string;
    judicialDivision?: string;
    assignedUsers?: string[];
    id?: string;
  },
): Omit<Matter, 'referenceNumber'> {
  const parties = appellateParties(parent.parties, fields.whoAppealed);
  return {
    id: fields.id || '',
    firmId: parent.firmId,
    title: `Appeal — ${parent.title}`,
    type: parent.type,
    subCategory: parent.subCategory,
    clientId: parent.clientId,
    // The appellate file carries its OWN Appeal No; the originating suit
    // number stays on the originating matter (suitNumber left blank here).
    suitNumber: '',
    appealNumber: (fields.appealNumber || '').trim(),
    appealType: (fields.appealType || '').trim() || undefined,
    whoAppealed: (fields.whoAppealed || '').trim() || undefined,
    parentMatterId: parent.id,
    court: fields.court,
    judicialDivision: (fields.judicialDivision || '').trim(),
    stage: 'Intake',
    stageLastUpdated: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    status: MatterStatus.Active,
    opposingCounsel: parent.opposingCounsel,
    hourlyRate: parent.hourlyRate,
    fixedFeeAmount: parent.fixedFeeAmount,
    billingModel: (parent.billingModel as BillingModel) || BillingModel.Hourly,
    billingPercentage: parent.billingPercentage,
    billingBase: parent.billingBase,
    assignedUsers: (fields.assignedUsers || parent.assignedUsers || []).slice(),
    billingAccess: [],
    parties,
    specialtyData: {
      ...(parent.specialtyData || {}),
      firmRepresentingRole: appellateRoleForWho(fields.whoAppealed),
    },
  } as Omit<Matter, 'referenceNumber'>;
}
