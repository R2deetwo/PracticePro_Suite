/**
 * DiaryRow — one hearing row of the Court Mode diary (ROUND 55 extraction:
 * DiaryView hit its size ratchet, and the row is a self-contained unit).
 *
 * ROUND 54: real names replace the "Colleague" badge; the trailing
 * Move-to-My-diary action sits beside the tappable card (valid HTML —
 * never a button inside a button).
 * ROUND 55 (owner spec §3c): My-diary entries the viewer joined as an
 * attendee (not matter team) carry REMOVE FROM MY DIARY, and the
 * highlighted badge shows BOTH the next upcoming date and the time.
 */
import React from "react";
import { UserMinus, UserPlus } from "lucide-react";
import { Button } from "../../ui";
import type { DiaryEntry } from "../courtModeUtils";
import { lagosToday } from "../../../utils/lagosDate";

/** What a Move-to-My-diary tap targets. */
export interface MoveToMyDiaryPayload {
  matterId: string;
  /** The stored hearing row when one exists; a synthesized/
   *  matter-level date omits it (the move joins the matter). */
  hearingId?: string;
}

/** ROUND 55: what a Remove-from-My-diary tap targets — always a REAL
 *  hearing the viewer joined as an attendee (never a matter roster row). */
export interface RemoveFromMyDiaryPayload {
  matterId: string;
  hearingId: string;
}

const DIARY_ROW_CLASSES = "min-h-14 justify-start gap-3 px-3 py-2 text-left focus-visible:ring-2 focus-visible:ring-primary-500";

/** ROUND 55 (owner spec §3c): the highlighted badge shows BOTH the next
 *  upcoming date and the time — `22 Jan · 5:27 am`. Today collapses to the
 *  time only (the group header already says TODAY); tomorrow reads
 *  `Tomorrow · 9:00 am`; a different calendar year carries the year. */
export function diaryWhenBadge(entry: DiaryEntry): string {
  if (!entry.timeLabel) return "";
  const dayParts = String(entry.dayKey || "").split("-").map(Number);
  const todayParts = String(lagosToday()).split("-").map(Number);
  if (dayParts.length !== 3 || todayParts.length !== 3) return entry.timeLabel;
  const sameDay = dayParts.every((p, i) => p === todayParts[i]);
  if (sameDay) return entry.timeLabel;
  const [y, m, d] = dayParts;
  const month = new Date(Date.UTC(y, (m || 1) - 1, d || 1)).toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
  const tomorrowKey = (() => {
    const dt = new Date(Date.UTC(todayParts[0], todayParts[1] - 1, todayParts[2] + 1));
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
  })();
  if (String(entry.dayKey) === tomorrowKey) return `Tomorrow · ${entry.timeLabel}`;
  const year = y !== todayParts[0] ? ` ${y}` : "";
  return `${d} ${month}${year} · ${entry.timeLabel}`;
}

export const DiaryRow: React.FC<{
  entry: DiaryEntry;
  showMoveAction: boolean;
  showRemoveAction: boolean;
  onOpen: (matterId: string) => void;
  onMoveToMyDiary?: (payload: MoveToMyDiaryPayload) => void;
  onRemoveFromMyDiary?: (payload: RemoveFromMyDiaryPayload) => void;
}> = ({ entry, showMoveAction, showRemoveAction, onOpen, onMoveToMyDiary, onRemoveFromMyDiary }) => {
  // ROUND 54: the REAL names — "You" for your own entries, the attending
  // lawyers' names for a colleague's, "Unassigned" when nobody is on it.
  const who = entry.isMine ? "You" : entry.lawyerNames.join(", ") || "Unassigned";
  const move =
    showMoveAction && onMoveToMyDiary ? (
      <Button
        variant="ghost"
        size="sm"
        type="button"
        icon={UserPlus}
        aria-label={`Move ${entry.matterTitle} to my diary`}
        title="Move to My diary"
        onClick={(e: React.MouseEvent) => {
          e.stopPropagation();
          void onMoveToMyDiary({ matterId: entry.matterId, hearingId: entry.hearingId });
        }}
        className="shrink-0 self-center px-2"
      >
        <span className="text-3xs font-black uppercase tracking-widest">Mine</span>
      </Button>
    ) : null;
  const remove =
    showRemoveAction && onRemoveFromMyDiary ? (
      <Button
        variant="ghost"
        size="sm"
        type="button"
        icon={UserMinus}
        aria-label={`Remove ${entry.matterTitle} from my diary`}
        title="Remove from My diary — you stop receiving alerts for it"
        onClick={(e: React.MouseEvent) => {
          e.stopPropagation();
          void onRemoveFromMyDiary({ matterId: entry.matterId, hearingId: entry.hearingId });
        }}
        className="shrink-0 self-center px-2"
      >
        <span className="text-3xs font-black uppercase tracking-widest">Remove</span>
      </Button>
    ) : null;
  return (
    <div className="flex items-stretch gap-1.5">
      <Button
        variant="outline"
        size="md"
        type="button"
        minTouchTarget
        onClick={() => onOpen(entry.matterId)}
        className={`${DIARY_ROW_CLASSES} min-w-0 flex-1`}
      >
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-bold text-primary-700 dark:text-primary-300">{diaryWhenBadge(entry)}</span>
            <span className="truncate text-2xs font-semibold text-subtle">{entry.courtRoom ?? ""}</span>
          </span>
          <span className="mt-0.5 block line-clamp-2 break-words text-sm font-bold leading-snug">{entry.matterTitle}</span>
          <span className="block truncate text-xs font-medium text-subtle">
            {[entry.suitNumber, entry.court].filter(Boolean).join(" · ")}
          </span>
          {who || entry.lastOrderSnippet ? (
            <span className="mt-0.5 block truncate text-xs text-subtle">
              {who ? `${who} · ` : ""}
              {/* ROUND 23 (owner vocabulary): Last endorsement — never "Last order". */}
              {entry.lastOrderSnippet ? `Last endorsement: "${entry.lastOrderSnippet}"` : ""}
            </span>
          ) : null}
        </span>
      </Button>
      {move}
      {remove}
    </div>
  );
};
