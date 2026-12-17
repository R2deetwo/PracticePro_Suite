/**
 * vox/types.ts — the context payload for the context-aware Vox engine
 * (ROUND 42, owner spec 2026-12-01).
 *
 * ONE contract feeds every inline Vox surface: the endorsement editor
 * footer, Calendar/Research workflows, Tasks, Events, Forms/Dialogs and
 * Messages composers — while the main ALOA FAB keeps its global flows.
 * The payload mirrors the backend action (convex/voiceCapture.ts
 * formatVoxText) exactly; surfaces never invent other values.
 */

export type VoxSurface =
  | 'endorsement'
  | 'task'
  | 'event'
  | 'calendar'
  | 'research'
  | 'form'
  | 'message';

export type VoxMode = 'dictate' | 'reformat' | 'append';

/** One structured entity-context line (matter title, suit number, court,
 *  property/client name, active calendar date, research thread, message
 *  channel …). Reference-only grounding — the backend never copies from
 *  it into the output. */
export interface VoxEntityContextLine {
  key: string;
  value: string;
}

/** Descriptor of one fillable form field for the form surface. */
export interface VoxFieldDescriptor {
  key: string;
  label?: string;
  type?: string;
  /** Current value so the backend can honour the no-clobber rule (fields
   *  already filled by the user are left alone unless the dictation
   *  explicitly restates them). */
  currentValue?: string;
}

/** Result of the Stage-B formatting pass. Text surfaces fill `formatted`;
 *  the form surface also maps extracted values into `fields`. */
export interface VoxFormatOutcome {
  formatted: string;
  fields: Record<string, string>;
}

export interface VoxFormatRequest {
  surface: VoxSurface;
  mode: VoxMode;
  /** The dictated raw transcript (dictate/append) or the existing
   *  unformatted text (reformat). */
  text: string;
  /** Existing text already in the field — context only for append/reformat. */
  existingText?: string;
  entityContext?: VoxEntityContextLine[];
  formFields?: VoxFieldDescriptor[];
  /** CHUNK 1 (owner spec 2026-12-08): the explicit Nigerian legal section
   *  the text belongs to (writ_endorsement, motion_prayers, motion_grounds,
   *  authorities, affidavit, witness_statement, statement_of_claim,
   *  statement_of_defence, case_note, court_endorsement). When set, the
   *  backend applies the DEDICATED section formatter — styles never mix. */
  sectionType?: string;
}
