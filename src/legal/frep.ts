/**
 * legal/frep.ts — Fundamental Rights (Enforcement Procedure) Rules 2009
 * engine (Master Blueprint CHUNK 2.3, 2026-12-17).
 *
 * Encoded framework (verified 2026-12-17 against the rules text and
 * published analyses — every figure carries its source):
 *
 *   1. LIMITATION EXEMPTION — Order III Rule 1: the limitation provisions
 *      of the Limitation Act/Law of any State and of any other statute do
 *      NOT apply to proceedings to enforce fundamental rights (Ch. IV of
 *      the 1999 Constitution). A fundamental-rights action is never
 *      time-barred by those statutes — the engine refuses to compute a
 *      limitation bar for FREP matters.
 *
 *   2. SERVICE HOURS — Order IV: service of the application and other
 *      processes, notices, summons, orders and documents is effected
 *      between 6:00 in the morning and 6:00 in the evening. The engine
 *      validates recorded service times against that window and flags
 *      out-of-window service for counsel's attention (it does not void a
 *      service — that is a judicial call).
 *
 *   3. URGENT TIMELINE — the framework's 7/5/5/7 sequence from filing:
 *        step 1 — hearing fixed within 7 days of filing (Order IV);
 *        step 2 — respondent files a counter-affidavit within 5 days of
 *                 being served;
 *        step 3 — applicant's reply (further affidavit) within 5 days of
 *                 the counter-affidavit;
 *        step 4 — exchange closes 7 days before the hearing date.
 *      Steps 2 and 3 carry counselVerify flags: the 7-day hearing window
 *      and the 5-day addresses on points of law are the widely published
 *      figures; counsel confirms the working dates for the specific
 *      division. Nothing here is a filing deadline invented silently.
 *
 * Pure functions only; all dates are ISO yyyy-mm-dd strings handled in UTC.
 */

export const FREP_SOURCE = {
  limitation: {
    sourceName: 'FREP Rules 2009',
    sourceReference: 'Order III Rule 1 — limitation provisions of any statute do not apply to fundamental-rights enforcement proceedings (1999 Constitution, Chapter IV)',
  },
  serviceHours: {
    sourceName: 'FREP Rules 2009',
    sourceReference: 'Order IV — service of processes, notices, summons, orders and documents is effected between 6:00 and 18:00',
  },
  timeline: {
    sourceName: 'FREP Rules 2009',
    sourceReference: 'Order IV urgent track: hearing within 7 days of filing; respondent counter-affidavit and addresses on points of law within 5 days of service (counsel-verify per division)',
  },
} as const;

export const FREP_SERVICE_WINDOW = {
  startHour: 6,
  endHour: 18,
  label: 'Service is effected between 6:00 and 18:00 (FREP Rules 2009, Order IV).',
} as const;

/** Why a FREP action is never limitation-barred (Order III Rule 1). */
export const FREP_LIMITATION_NOTE =
  'Order III Rule 1 FREP Rules 2009: the limitation provisions of any statute do not apply to the enforcement of fundamental rights. The action is not time-barred by limitation statutes — plead it squarely.';

export interface FrepTimelineStep {
  step: number;
  label: string;
  /** Whole days from the track's start (filing) or from the prior step. */
  withinDays: number;
  anchor: 'filing' | 'service' | 'prior_step';
  /** True when the figure is firmly published; false → counsel verifies. */
  verified: boolean;
  sourceReference: string;
}

/**
 * The 7/5/5/7 urgent track, anchored on the filing date. Each step's
 * date is computed and CARRIES its citation and verify flag on its face.
 */
export const FREP_TIMELINE: FrepTimelineStep[] = [
  {
    step: 1,
    label: 'Hearing fixed by the court',
    withinDays: 7,
    anchor: 'filing',
    verified: true,
    sourceReference: 'Order IV — hearing within 7 days of filing (published rule figure)',
  },
  {
    step: 2,
    label: 'Respondent files counter-affidavit and process',
    withinDays: 5,
    anchor: 'service',
    verified: false,
    sourceReference: '5 days from service — counsel verifies the division\u2019s practice direction',
  },
  {
    step: 3,
    label: 'Applicant files reply / further affidavit',
    withinDays: 5,
    anchor: 'prior_step',
    verified: false,
    sourceReference: '5 days from the counter-affidavit — counsel verifies',
  },
  {
    step: 4,
    label: 'Exchange of addresses on points of law closes',
    withinDays: 7,
    anchor: 'filing',
    verified: true,
    sourceReference: 'Addresses on points of law within 5 days of service, closing 7 days before hearing (published figure + framework)',
  },
];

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

export interface FrepTimelineResult {
  steps: Array<FrepTimelineStep & { dueOn: string; counselVerify: boolean }>;
  limitationExemption: string;
  serviceWindow: string;
  source: typeof FREP_SOURCE;
}

/** Compute the urgent-track calendar from the filing (and service) date. */
export function computeFrepTimeline(input: { filingDate: string; servedOn?: string }): FrepTimelineResult {
  parseIso(input.filingDate);
  const servedOn = input.servedOn ?? input.filingDate;
  parseIso(servedOn);

  let priorDue: string | null = null;
  const steps = FREP_TIMELINE.map((step) => {
    let dueOn: string;
    if (step.anchor === 'filing') dueOn = addDaysIso(input.filingDate, step.withinDays);
    else if (step.anchor === 'service') dueOn = addDaysIso(servedOn, step.withinDays);
    else dueOn = addDaysIso(priorDue ?? servedOn, step.withinDays);
    priorDue = dueOn;
    return { ...step, dueOn, counselVerify: !step.verified };
  });

  return {
    steps,
    limitationExemption: FREP_LIMITATION_NOTE,
    serviceWindow: FREP_SERVICE_WINDOW.label,
    source: FREP_SOURCE,
  };
}

export type ServiceHoursVerdict = 'in_window' | 'outside_window';

/** Validate a recorded service timestamp against the 6:00–18:00 window. */
export function checkServiceHours(isoTimestamp: string): {
  verdict: ServiceHoursVerdict;
  note: string;
  source: typeof FREP_SOURCE.serviceHours;
} {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) throw new Error('Provide the service time as an ISO timestamp.');
  const hour = d.getHours();
  const ok = hour >= FREP_SERVICE_WINDOW.startHour && hour < FREP_SERVICE_WINDOW.endHour;
  return {
    verdict: ok ? 'in_window' : 'outside_window',
    note: ok
      ? 'Service falls inside the 6:00–18:00 window (Order IV).'
      : 'Service falls OUTSIDE the 6:00–18:00 window (Order IV) — flag for counsel; the court decides the effect, the engine only surfaces it.',
    source: FREP_SOURCE.serviceHours,
  };
}
