/**
 * ROUND 1 — Workstream B2: the administrative re-fix builder.
 * ─────────────────────────────────────────────────────────────────────────
 * Pure, deterministic construction of the recordProceeding arguments for an
 * administrative next-date change (the matter form's input, a diary edit,
 * the Endorsement editor's date line — the W4–W8 writer sites of
 * docs/audit/court-proceedings.md). No sitting is claimed (kind='refix',
 * sittingDate must stay absent) and the note is a MECHANICAL statement of
 * what the write did — typed code, zero legal content, zero invention:
 *
 *   Date: 09/12/2026
 *   Next court date re-fixed from 14/01/2026 to 03/02/2026.
 *
 * The note lands as a 'user' case note (never a fake endorsement), and the
 * proceedings row + the audit trail carry the durable record of the change.
 */
import type { Matter } from "../types";
import { formatLagosDayKeyShort, lagosDayKeyOf } from "./lagosDate";

export interface RefixInput {
  matter: Pick<Matter, "id" | "title" | "nextAdjournedDate">;
  /** The new day key; '' CLEARS the matter's next date. */
  newDayKey: string;
  /** Optional Lagos wall-clock time for the diary row. */
  timeHHmm?: string | null;
  /** Which surface re-fixed: inline_edit | matter_form | event_form | date_sync. */
  source: string;
  purpose?: string;
  eventType?: string;
  eventTitle?: string;
  /** Idempotency key (double-submit guard) — generated when omitted. */
  idempotencyKey?: string;
}

/** The mechanical note: a plain statement of what the write did. */
export function refixNoteText(oldDayKey: string, newDayKey: string, nowDayKey: string): string {
  const today = formatLagosDayKeyShort(nowDayKey);
  const oldLabel = oldDayKey ? formatLagosDayKeyShort(oldDayKey) : "";
  const newLabel = newDayKey ? formatLagosDayKeyShort(newDayKey) : "";
  const lines = [`Date: ${today || ""}`];
  if (!newDayKey) {
    lines.push(oldLabel ? `Next court date cleared (was ${oldLabel}).` : "Next court date cleared.");
  } else if (oldLabel) {
    lines.push(`Next court date re-fixed from ${oldLabel} to ${newLabel}.`);
  } else {
    lines.push(`Next court date fixed for ${newLabel}.`);
  }
  return lines.join("\n");
}

/** Build the recordProceeding args for an administrative re-fix. */
export function buildRefixArgs(input: RefixInput, nowDayKey: string) {
  const oldDayKey = lagosDayKeyOf(input.matter.nextAdjournedDate || undefined);
  const newDayKey = lagosDayKeyOf(input.newDayKey || undefined);
  return {
    kind: "refix" as const,
    matterId: input.matter.id,
    endorsementText: refixNoteText(oldDayKey, newDayKey, nowDayKey),
    noteType: "user" as const,
    nextAdjournedDate: newDayKey,
    nextAdjournedTime: input.timeHHmm ?? undefined,
    addToDiary: true,
    purpose: input.purpose,
    eventType: input.eventType,
    eventTitle: input.eventTitle,
    source: input.source,
    idempotencyKey: input.idempotencyKey ?? crypto.randomUUID(),
  };
}
