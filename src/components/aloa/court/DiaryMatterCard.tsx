/**
 * Round 21 — the collapsed matter summary card (the diary's NEEDS A NEW DATE
 * and NO DATE RECORDED lists): title / suit · court · division / responsible
 * counsel / document count, straight from current matter data.
 *
 * ROUND 54 (owner spec 2026-12-07, Firm diary control): the anonymous
 * "Colleague" badge is gone — the real counsel names already render on the
 * card (that IS the attribution); a Firm-diary card the viewer is not on
 * carries a one-tap MOVE TO MY DIARY action beside the tappable card.
 */
import React from "react";
import { UserPlus } from "lucide-react";
import { Button } from "../../ui";
import type { CourtMatter } from "../courtModeUtils";

const DIARY_ROW_CLASSES = "min-h-14 justify-start gap-3 px-3 py-2 text-left focus-visible:ring-2 focus-visible:ring-primary-500";

export const DiaryMatterCard: React.FC<{
  courtMatter: CourtMatter;
  showMoveAction: boolean;
  userNames: Record<string, string>;
  documentCountByMatter: Record<string, number>;
  onOpen: (matterId: string) => void;
  onMoveToMyDiary?: (payload: { matterId: string }) => void;
}> = ({ courtMatter, showMoveAction, userNames, documentCountByMatter, onOpen, onMoveToMyDiary }) => {
  const matter = courtMatter.matter;
  // ROUND 54: the REAL names — full counsel names, "Unassigned" when the
  // matter has nobody on it (never the anonymous "Colleague" badge).
  const counsel = (matter.assignedUsers || []).map((id) => userNames[id] ?? id);
  const docCount = documentCountByMatter[matter.id] ?? 0;
  const move =
    showMoveAction && onMoveToMyDiary ? (
      <Button
        variant="ghost"
        size="sm"
        type="button"
        icon={UserPlus}
        aria-label={`Move ${matter.title} to my diary`}
        title="Move to My diary"
        onClick={(e) => {
          e.stopPropagation();
          void onMoveToMyDiary({ matterId: matter.id });
        }}
        className="shrink-0 self-center px-2"
      >
        <span className="text-3xs font-black uppercase tracking-widest">Mine</span>
      </Button>
    ) : null;
  return (
    <div className="flex items-stretch gap-1.5">
      <Button
        variant="outline"
        size="md"
        type="button"
        minTouchTarget
        onClick={() => onOpen(matter.id)}
        className={`${DIARY_ROW_CLASSES} min-w-0 flex-1`}
      >
        <span className="min-w-0 flex-1">
          <span className="block line-clamp-2 break-words text-sm font-bold leading-snug">{matter.title}</span>
          <span className="block truncate text-xs font-medium text-subtle">
            {[matter.suitNumber, matter.court, matter.judicialDivision].filter(Boolean).join(" · ")}
          </span>
          <span className="mt-0.5 block truncate text-xs text-subtle">
            {counsel.length ? counsel.join(", ") : "Unassigned"}
          </span>
          <span className="mt-0.5 block text-2xs text-subtle">
            {docCount} document{docCount === 1 ? "" : "s"}
          </span>
        </span>
      </Button>
      {move}
    </div>
  );
};

export default DiaryMatterCard;
