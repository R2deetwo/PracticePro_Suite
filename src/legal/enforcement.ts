/**
 * legal/enforcement.ts — Sheriffs and Civil Process Act execution engine
 * (Master Blueprint CHUNK 2.4, 2026-12-17): the three judgment-enforcement
 * chains as deterministic calendars with every figure carrying its source.
 *
 * Encoded framework (verified 2026-12-17 — SCPA text, Judgments
 * (Enforcement) Rules, published court analyses; the 15-day sheriff
 * holding is the owner's encoded framework figure, flagged for counsel):
 *
 *   GARNISHEE (money in the hands of a third party):
 *     Form 25 — the judgment creditor files the garnishee application
 *     (affidavit in support) → the court issues the GARNISHEE ORDER NISI
 *     (Form 26) → the nisi must be served on the garnishee and the
 *     judgment debtor and served at least 14 days before the hearing for
 *     the ORDER ABSOLUTE → the court makes the order absolute and the
 *     debt standing to the credit of the judgment debtor is paid over.
 *
 *   WRIT OF FiFa (Fieri Facias — levy against movable property):
 *     Forms 5/6 per the framework → the sheriff attaches/seizes the
 *     goods → notice/proclamation of sale (14 days) → public auction →
 *     a sale of immovable property is NOT ABSOLUTE until 21 days after
 *     the sale (the certificate of title issues thereafter) → the
 *     framework's 15-day holding period between attachment and sale is
 *     counselVerify (flagged, never asserted as settled law).
 *
 *   COMMITTAL (enforcing a court order):
 *     the order + FORM 48 (penal notice) served on the disobeying party
 *     → FORM 49 (notice of committal application) served NOT LESS THAN
 *     2 CLEAR DAYS after service of Form 48 → committal hearing.
 *     The 2 clear days are the strict, frequently-misapplied
 *     requirement — the engine refuses to certify a valid committal
 *     hearing date when the gap is shorter.
 *
 *   JUDGMENT SUMMONS (Forms 13/14/15 — instalment/default track):
 *     default of payment under an instalment order exposes the judgment
 *     debtor to committal for a term NOT EXCEEDING 6 WEEKS (SCPA).
 *
 *   POST-JUDGMENT INTEREST: 10% per annum on judgment debt (FCT High
 *     Court (Civil Procedure) Rules, Order 39 Rule 4 — the framework's
 *     statutory default), computed in exact kobo integers.
 *
 * Pure functions; money is kobo integers (house rule); every computed
 * date carries the governing citation on its face.
 */

import { applyExactRateKobo } from './moneyMath';

export const ENFORCEMENT_SOURCES = {
  garnishee: {
    sourceName: 'Sheriffs and Civil Process Act',
    sourceReference: 'Garnishee chain: Form 25 application → Form 26 order nisi → service at least 14 days before the order-absolute hearing → order absolute',
  },
  fifa: {
    sourceName: 'Sheriffs and Civil Process Act',
    sourceReference: 'Writ of FiFa (Forms 5/6): attachment → 14-day sale notice → public auction; sale of immovable property not absolute until 21 days after the sale; 15-day holding per framework (counsel-verify)',
  },
  committal: {
    sourceName: 'Judgments (Enforcement) Rules / SCPA',
    sourceReference: 'Form 48 (penal notice) → Form 49 served not less than 2 clear days after Form 48 → committal hearing',
  },
  judgmentSummons: {
    sourceName: 'Sheriffs and Civil Process Act',
    sourceReference: 'Judgment summons (Forms 13/14/15): default of an instalment order exposes the debtor to committal not exceeding 6 weeks',
  },
  postJudgmentInterest: {
    sourceName: 'FCT High Court (Civil Procedure) Rules',
    sourceReference: 'Order 39 Rule 4 — post-judgment interest at 10% per annum on the judgment debt',
  },
} as const;

export const GARNISHEE_ABSOLUTE_SERVICE_DAYS = 14;
export const FIFA_SALE_NOTICE_DAYS = 14;
export const FIFA_ABSOLUTE_SALE_DAYS = 21;
export const FIFA_SHERIFF_HOLDING_DAYS = 15; // framework figure — counsel-verify
export const COMMITTAL_CLEAR_DAYS = 2;
export const JUDGMENT_SUMMONS_MAX_WEEKS = 6;
export const POST_JUDGMENT_INTEREST_BPS = 1000; // 10% per annum

function parseIso(s: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error('Dates must be ISO yyyy-mm-dd.');
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new Error('Invalid date.');
  return d;
}

const addDaysIso = (iso: string, days: number): string => {
  const d = parseIso(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export interface ChainEntry {
  step: string;
  form: string;
  dueOn: string | null;
  /** True when the figure is settled law; false → counsel verifies first. */
  counselVerify: boolean;
  note: string;
}

// ─── Garnishee chain ────────────────────────────────────────────────────────

export interface GarnisheePlanInput {
  /** ISO date the order nisi was (or will be) served. */
  nisiServedOn: string;
}
export interface GarnisheePlan {
  entries: ChainEntry[];
  /** Earliest lawful date for the order-absolute hearing. */
  earliestAbsoluteHearingOn: string;
  source: typeof ENFORCEMENT_SOURCES.garnishee;
}

/** Garnishee Form 25 → Form 26 nisi → absolute: the 14-day service gate. */
export function computeGarnisheePlan(input: GarnisheePlanInput): GarnisheePlan {
  const earliestAbsoluteHearingOn = addDaysIso(input.nisiServedOn, GARNISHEE_ABSOLUTE_SERVICE_DAYS);
  return {
    entries: [
      {
        step: 'File the garnishee application (affidavit in support)',
        form: 'Form 25',
        dueOn: null,
        counselVerify: false,
        note: 'Filed in the registry; the court thereupon issues the order nisi.',
      },
      {
        step: 'Garnishee order nisi issued and served on the garnishee and the judgment debtor',
        form: 'Form 26 (nisi)',
        dueOn: input.nisiServedOn,
        counselVerify: false,
        note: 'Service on BOTH the garnishee and the judgment debtor before the absolute hearing.',
      },
      {
        step: 'Order-absolute hearing — served at least 14 days before it',
        form: 'Order Absolute',
        dueOn: earliestAbsoluteHearingOn,
        counselVerify: false,
        note: `${GARNISHEE_ABSOLUTE_SERVICE_DAYS} days minimum between nisi service and the absolute hearing (SCPA practice; courts have declined absolute orders where the gap is shorter).`,
      },
    ],
    earliestAbsoluteHearingOn,
    source: ENFORCEMENT_SOURCES.garnishee,
  };
}

// ─── Writ of FiFa chain ─────────────────────────────────────────────────────

export interface FifaPlanInput {
  /** ISO date the sheriff attached the goods. */
  attachedOn: string;
  /** Is the sale against immovable property (21-day absolute-sale rule)? */
  immovable?: boolean;
}
export interface FifaPlan {
  entries: ChainEntry[];
  saleNotBeforeOn: string;
  absoluteOn: string | null;
  source: typeof ENFORCEMENT_SOURCES.fifa;
}

/** Writ of FiFa: attachment → notice → auction → absolute sale window. */
export function computeFifaPlan(input: FifaPlanInput): FifaPlan {
  parseIso(input.attachedOn);
  // The framework's 15-day holding between attachment and sale.
  const saleNotBeforeOn = addDaysIso(input.attachedOn, FIFA_SHERIFF_HOLDING_DAYS);
  const noticeDueOn = addDaysIso(input.attachedOn, FIFA_SALE_NOTICE_DAYS);
  const absoluteOn = input.immovable ? addDaysIso(saleNotBeforeOn, FIFA_ABSOLUTE_SALE_DAYS) : null;
  return {
    entries: [
      {
        step: 'Writ of FiFa issued; sheriff levies against the goods',
        form: 'Forms 5/6',
        dueOn: input.attachedOn,
        counselVerify: false,
        note: 'Attachment (seizure) starts the enforcement clock.',
      },
      {
        step: 'Notice/proclamation of sale',
        form: 'Notice of sale',
        dueOn: noticeDueOn,
        counselVerify: false,
        note: `${FIFA_SALE_NOTICE_DAYS}-day sale notice within the framework.`,
      },
      {
        step: 'Public auction may proceed',
        form: 'Sale',
        dueOn: saleNotBeforeOn,
        counselVerify: true,
        note: `${FIFA_SHERIFF_HOLDING_DAYS}-day holding between attachment and sale is the framework figure — counsel verifies the division's practice.`,
      },
      ...(input.immovable
        ? [
            {
              step: 'Sale becomes ABSOLUTE (certificate of title thereafter)',
              form: 'Absolute sale',
              dueOn: absoluteOn,
              counselVerify: false,
              note: `A sale of immovable property is not absolute until ${FIFA_ABSOLUTE_SALE_DAYS} days after the sale.`,
            },
          ]
        : []),
    ],
    saleNotBeforeOn,
    absoluteOn,
    source: ENFORCEMENT_SOURCES.fifa,
  };
}

// ─── Committal chain (Form 48 → Form 49) ────────────────────────────────────

export interface CommittalPlanInput {
  /** ISO date Form 48 (order + penal notice) was served. */
  form48ServedOn: string;
  /** Proposed date for serving Form 49 / hearing the committal. */
  form49ServedOn?: string;
}
export interface CommittalPlan {
  entries: ChainEntry[];
  /** Earliest lawful Form 49 service date (≥2 clear days after Form 48). */
  earliestForm49On: string;
  /** null = compliant; string = the reason the gap is defective. */
  defect: string | null;
  source: typeof ENFORCEMENT_SOURCES.committal;
}

/**
 * Form 48 → Form 49 with the 2-CLEAR-DAYS gate. A committal founded on a
 * shorter gap is refused certification — the strict requirement courts
 * enforce.
 */
export function computeCommittalPlan(input: CommittalPlanInput): CommittalPlan {
  parseIso(input.form48ServedOn);
  const earliestForm49On = addDaysIso(input.form48ServedOn, COMMITTAL_CLEAR_DAYS + 1);
  let defect: string | null = null;
  if (input.form49ServedOn) {
    parseIso(input.form49ServedOn);
    const gapDays = Math.round(
      (parseIso(input.form49ServedOn).getTime() - parseIso(input.form48ServedOn).getTime()) / 86_400_000,
    );
    if (gapDays < COMMITTAL_CLEAR_DAYS + 1) {
      defect = `Form 49 served only ${gapDays} day(s) after Form 48 — the rule requires not less than TWO CLEAR DAYS after service. Courts have set committals aside on exactly this defect.`;
    }
  }
  return {
    entries: [
      {
        step: 'Serve the order together with the penal notice',
        form: 'Form 48',
        dueOn: input.form48ServedOn,
        counselVerify: false,
        note: 'The order and Form 48 must be served on the party to be committed.',
      },
      {
        step: 'Serve the notice of the committal application',
        form: 'Form 49',
        dueOn: input.form49ServedOn ?? earliestForm49On,
        counselVerify: false,
        note: `Not less than ${COMMITTAL_CLEAR_DAYS} clear days after Form 48 service.`,
      },
      {
        step: 'Committal hearing',
        form: 'Motion',
        dueOn: null,
        counselVerify: false,
        note: 'Strict proof of service of BOTH forms is the foundation — the defect above, if any, is dispositive.',
      },
    ],
    earliestForm49On,
    defect,
    source: ENFORCEMENT_SOURCES.committal,
  };
}

// ─── Judgment summons + post-judgment interest ──────────────────────────────

export const JUDGMENT_SUMMONS_NOTE = `Judgment summons (Forms 13/14/15): an instalment order may be made; default of payment exposes the judgment debtor to committal for a term not exceeding ${JUDGMENT_SUMMONS_MAX_WEEKS} weeks (SCPA).`;

/**
 * Post-judgment interest at the statutory 10% per annum (FCT HC Order 39
 * Rule 4), pro-rated by days, computed in exact kobo integers (half-up).
 */
export function computePostJudgmentInterest(input: {
  judgmentDebtKobo: number;
  /** Whole days from the judgment date to the payment/valuation date. */
  days: number;
}): {
  interestKobo: number;
  totalDueKobo: number;
  rateBps: number;
  annualBasis: 365;
  source: typeof ENFORCEMENT_SOURCES.postJudgmentInterest;
} {
  if (!Number.isSafeInteger(input.judgmentDebtKobo) || input.judgmentDebtKobo < 0) {
    throw new Error('Judgment debt must be a non-negative safe integer number of kobo.');
  }
  if (!Number.isSafeInteger(input.days) || input.days < 0) {
    throw new Error('Days must be a non-negative whole number.');
  }
  // interest = debt × 10% × days/365 — exact integer math via BigInt.
  const annual = applyExactRateKobo(input.judgmentDebtKobo, POST_JUDGMENT_INTEREST_BPS);
  const interestKobo = Number((BigInt(annual) * BigInt(input.days) + 182n) / 365n); // half-up on the daily pro-rata
  return {
    interestKobo,
    totalDueKobo: input.judgmentDebtKobo + interestKobo,
    rateBps: POST_JUDGMENT_INTEREST_BPS,
    annualBasis: 365,
    source: ENFORCEMENT_SOURCES.postJudgmentInterest,
  };
}
