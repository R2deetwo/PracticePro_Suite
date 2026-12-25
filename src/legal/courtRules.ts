/**
 * legal/courtRules.ts — Supreme Court filing windows under Order 4 Rule 15
 * of the Supreme Court Rules 2024 (Master Blueprint CHUNK 2.2, 2026-12-17).
 *
 * THE RULE (quoted verbatim from the 2024 Rules, effective 1 August 2024):
 *   "The time provided by the Rules for filing of process shall be
 *    automatically extended in the first instance for the same period. In
 *    the second instance with payment of penalty for the time the
 *    applicant is in default but not exceeding the prescribed time.
 *    Thereafter, no application for extension of time shall be entertained
 *    except in an appeal against death sentence."
 *
 * How the three stages work (as clarified in practice and by the CJN's
 * memorandum of 19 November 2024):
 *   - Stage 1 (first instance): the prescribed window is automatically
 *     extended for the SAME period — of right, no penalty, no application.
 *   - Stage 2 (second instance): a further window of the same length,
 *     against payment of a penalty for the period of default.
 *   - Stage 3 (third instance): one further window of the same length,
 *     also against payment of the penalty.
 *   - After the three windows: ABSOLUTE foreclosure — the Court will not
 *     entertain any extension application (civil or criminal), the only
 *     statutory exception being an appeal against a death sentence.
 *
 * The engine is a pure calculator: it takes the process's prescribed
 * period, its original due date and how many of the three automatic
 * windows are already spent, and returns the stage, the last day of the
 * current window, whether a penalty attaches, and the foreclosure notice
 * once the windows are gone. Figures are exact day counts — never
 * invented, always carried with the governing citation on their face.
 */

export const SC_ORDER4_RULE15_RULE_TEXT =
  'The time provided by the Rules for filing of process shall be automatically extended in the first instance for the same period. In the second instance with payment of penalty for the time the applicant is in default but not exceeding the prescribed time. Thereafter, no application for extension of time shall be entertained except in an appeal against death sentence.';

/** The exact foreclosure language the blueprint pins for the UI. */
export const SC_FORECLOSURE_NOTICE =
  'Foreclosed under Order 4 Rule 15 Supreme Court Rules 2024. No further extension permitted.';

export const SC_ORDER4_RULE15_SOURCE = {
  sourceName: 'Supreme Court Rules 2024',
  sourceReference: 'Order 4 Rule 15 (three automatic windows, then absolute foreclosure; sole exception: appeal against death sentence) + CJN clarificatory memorandum of 19 November 2024',
} as const;

export type ScFilingStage =
  | 'within_time'
  | 'first_extension'
  | 'second_extension'
  | 'third_extension'
  | 'foreclosed'
  | 'death_sentence_exception';

export interface ScFilingPositionInput {
  /** The rule-prescribed filing window for the process, in whole days. */
  prescribedPeriodDays: number;
  /** The original last day of the prescribed window (ISO yyyy-mm-dd). */
  originalDueDate: string;
  /**
   * How many of the three automatic windows are already spent:
   * 0 = the prescribed window itself is still running; 3 = all windows gone.
   */
  extensionsUsed: 0 | 1 | 2 | 3;
  /** The sole statutory exception — an appeal against a death sentence. */
  appealAgainstDeathSentence?: boolean;
}

export interface ScFilingPosition {
  stage: ScFilingStage;
  /** Plain-language description of where the filing stands. */
  explanation: string;
  /** Last day (ISO) of the current window — null once foreclosed. */
  windowEndsOn: string | null;
  /** Days remaining in the current window (0 once foreclosed). */
  daysRemaining: number | null;
  /** Stage 2 and 3 windows run against a penalty for the default period. */
  penaltyApplies: boolean;
  /** The foreclosure notice once no window remains. */
  foreclosureNotice: string | null;
  source: typeof SC_ORDER4_RULE15_SOURCE;
}

const isoDay = (d: Date): string => d.toISOString().slice(0, 10);
const parseIso = (s: string): Date => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error('Dates must be ISO yyyy-mm-dd.');
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new Error('Invalid date.');
  return d;
};

function addDays(iso: string, days: number): string {
  const d = parseIso(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return isoDay(d);
}

function daysBetween(fromIso: string, toIso: string): number {
  const a = parseIso(fromIso).getTime();
  const b = parseIso(toIso).getTime();
  return Math.round((b - a) / 86_400_000);
}

/**
 * Compute where a filing stands on the Order 4 Rule 15 ladder. The
 * current window always ends at originalDueDate + extensionsUsed ×
 * prescribedPeriodDays (each automatic window is the SAME period).
 */
export function computeScFilingPosition(input: ScFilingPositionInput): ScFilingPosition {
  if (!Number.isSafeInteger(input.prescribedPeriodDays) || input.prescribedPeriodDays <= 0) {
    throw new Error('The prescribed filing period must be a positive whole number of days.');
  }
  if (![0, 1, 2, 3].includes(input.extensionsUsed)) {
    throw new Error('extensionsUsed must be 0, 1, 2 or 3 — the rule provides exactly three automatic windows.');
  }

  // The sole statutory exception: an appeal against a death sentence.
  if (input.appealAgainstDeathSentence) {
    return {
      stage: 'death_sentence_exception',
      explanation:
        'Appeal against a death sentence — the sole exception to the Order 4 Rule 15 lockout. Extension applications may still be entertained.',
      windowEndsOn: addDays(input.originalDueDate, input.prescribedPeriodDays * input.extensionsUsed),
      daysRemaining: null,
      penaltyApplies: false,
      foreclosureNotice: null,
      source: SC_ORDER4_RULE15_SOURCE,
    };
  }

  if (input.extensionsUsed >= 3) {
    return {
      stage: 'foreclosed',
      explanation:
        'All three automatic windows under Order 4 Rule 15 have been used. The Supreme Court will not entertain any extension application — civil or criminal (CJN memorandum, 19 November 2024).',
      windowEndsOn: null,
      daysRemaining: 0,
      penaltyApplies: false,
      foreclosureNotice: SC_FORECLOSURE_NOTICE,
      source: SC_ORDER4_RULE15_SOURCE,
    };
  }

  const windowEndsOn = addDays(input.originalDueDate, input.prescribedPeriodDays * input.extensionsUsed);
  const todayIso = isoDay(new Date());
  const daysRemaining = Math.max(0, daysBetween(todayIso, windowEndsOn));

  const stageLabels: Record<1 | 2 | 3, { stage: ScFilingStage; text: string }> = {
    1: {
      stage: 'first_extension',
      text: 'First automatic extension (same period, of right — no penalty, no application needed).',
    },
    2: {
      stage: 'second_extension',
      text: 'Second window — runs against payment of the penalty for the period of default (not exceeding the prescribed time).',
    },
    3: {
      stage: 'third_extension',
      text: 'Third (final) window — also against the penalty. After this the firm is foreclosed outright.',
    },
  };

  const label = input.extensionsUsed === 0
    ? { stage: 'within_time' as ScFilingStage, text: 'Within the prescribed filing window — file before it lapses to keep every option.' }
    : stageLabels[input.extensionsUsed as 1 | 2 | 3];

  return {
    stage: label.stage,
    explanation: label.text,
    windowEndsOn,
    daysRemaining,
    penaltyApplies: input.extensionsUsed >= 2,
    foreclosureNotice: null,
    source: SC_ORDER4_RULE15_SOURCE,
  };
}

export default { computeScFilingPosition, SC_FORECLOSURE_NOTICE, SC_ORDER4_RULE15_RULE_TEXT };
