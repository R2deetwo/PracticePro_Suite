/**
 * Round 19 — the Court Mode diary: My diary | Firm diary segmented toggle
 * (persisted), search (title / suit no. / lawyer), day-grouped hearing rows
 * (whole-card Buttons, min-h 56px, focus ring), NEEDS A NEW DATE cards and
 * the collapsed NO DATE RECORDED section. Skeleton rows while the firm data
 * loads (isDataLoaded); empty states per spec.
 *
 * ROUND 54 (owner spec 2026-12-07, Firm diary control): the anonymous
 * "Colleague" badge is gone — entries show the real lawyer names (and
 * "Unassigned" when nobody is on them); every Firm-diary entry you don't
 * own carries a one-tap MOVE TO MY DIARY action (the optimistic write and
 * the toast are the instant feedback); private matters stay strictly
 * hidden (canSeeMatter is applied upstream of every group).
 */
import PaneLayout from "../PaneLayout";
import React from "react";
import { CalendarDays, Scale, Search } from "lucide-react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger, Badge, EmptyState, Input, SkeletonList } from "../../ui";
import type { CourtDiary, DiaryScope } from "../courtModeUtils";
import { dayLabelOf } from "./format";
import { SegmentedToggle } from "./SegmentedToggle";
import { DiaryMatterCard } from "./DiaryMatterCard";
import { DiaryRow, MoveToMyDiaryPayload, RemoveFromMyDiaryPayload } from "./DiaryRow";
import { SYNTHESIZED_HEARING_ID_PREFIX } from "../courtModeUtils";

// ROUND 55: the row + the date/time badge live in DiaryRow.tsx (DiaryView
// was at its size ratchet); the payload types re-export for stability.
export type { MoveToMyDiaryPayload, RemoveFromMyDiaryPayload };

interface DiaryViewProps {
  diary: CourtDiary;
  query: string;
  onQueryChange: (query: string) => void;
  scope: DiaryScope;
  onScopeChange: (scope: DiaryScope) => void;
  onOpenMatter: (matterId: string) => void;
  onShowFirmDiary: () => void;
  onAddCourtDate: () => void;
  isDataLoaded: boolean;
  hasAnyCourtMatters: boolean;
  viewerId: string;
  /** Round 21: counsel names for the collapsed cards (id → name). */
  userNames: Record<string, string>;
  /** Round 21: documents per matter for the collapsed cards. */
  documentCountByMatter: Record<string, number>;
  headingRef: React.RefObject<HTMLHeadingElement>;
  /** ROUND 54 (Firm diary control): the Move-to-My-diary action handler —
   *  wired from AloaCourtMode (optimistic updateItem + toast). */
  onMoveToMyDiary?: (payload: MoveToMyDiaryPayload) => void;
  /** ROUND 55 (owner spec §3c): Remove-from-My-diary — entries in My diary
   *  the viewer joined as an attendee (especially when the file itself is
   *  not theirs) can be removed so alerts stop. */
  onRemoveFromMyDiary?: (payload: RemoveFromMyDiaryPayload) => void;
  /** ROUND 54 (APK gesture round): pull-to-refresh — the diary revalidates
   *  its live data when the pane is pulled (Convex reconnect + settle). */
  onPullToRefresh?: () => Promise<void> | void;
  /** ROUND 54 (RESERVED DESIGN — Firm-diary recent-updates badge): the slot
   *  beside the scope toggle where a "recent updates" badge will render
   *  once its feed exists (per-entry `updatedSince` watermarks — e.g. a
   *  colleague adjourning a matter dials the badge until the viewer opens
   *  the firm diary). Nothing renders until a badge node is provided. */
  recentUpdatesBadge?: React.ReactNode;
}

/** A matter without a tappable date — the collapsed summary card lives in
 *  DiaryMatterCard (title, suit · court · division, counsel, doc count). */

export const DiaryView: React.FC<DiaryViewProps> = ({
  diary,
  query,
  onQueryChange,
  scope,
  onScopeChange,
  onOpenMatter,
  onShowFirmDiary,
  onAddCourtDate,
  isDataLoaded,
  hasAnyCourtMatters,
  viewerId,
  userNames,
  documentCountByMatter,
  headingRef,
  onMoveToMyDiary,
  onRemoveFromMyDiary,
  onPullToRefresh,
  recentUpdatesBadge,
}) => {
  const hasResults = diary.groups.length > 0 || diary.needsNewDate.length > 0 || diary.noDate.length > 0;

  // Full-screen empty states: loading, no qualifying matters at all, and
  // the untouched My-diary-empty case. A SEARCH that matches nothing keeps
  // the search box mounted (the user must be able to refine the query).
  if (!isDataLoaded) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4">
        <SkeletonList count={5} />
      </div>
    );
  }
  if (!hasAnyCourtMatters) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-6">
        <EmptyState
          icon={<Scale className="h-6 w-6 text-slate-400" aria-hidden="true" />}
          title="Nothing here yet"
          description="Matters appear here once they carry a suit number, court or hearing date"
          actionLabel="Add a court date"
          onAction={onAddCourtDate}
        />
      </div>
    );
  }
  if (!hasResults && scope === "mine" && !query.trim()) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-6">
        <EmptyState
          icon={<CalendarDays className="h-6 w-6 text-slate-400" aria-hidden="true" />}
          title="Your diary is clear"
          description="Nothing in your diary for the next 14 days"
          actionLabel="Show firm diary"
          onAction={onShowFirmDiary}
        />
      </div>
    );
  }

  return (
    <PaneLayout
      scrollerProbe="court-scroller"
      bodyClassName="space-y-3 px-3 pb-[max(1rem,var(--safe-bottom))] pt-3"
      onPullToRefresh={onPullToRefresh}
    >
      <h2 ref={headingRef} tabIndex={-1} className="sr-only">
        {scope === "mine" ? "My court diary" : "Firm court diary"}
      </h2>
        <div className="flex items-center justify-between gap-2">
          <SegmentedToggle
            label="Diary scope"
            options={[{ value: "mine", label: "My diary" }, { value: "firm", label: "Firm diary" }]}
            value={scope}
            onChange={(value) => onScopeChange(value as DiaryScope)}
          />
          {/* ROUND 54 (RESERVED DESIGN — Firm-diary recent-updates badge):
              this slot is where a "N recent updates" chip will land once the
              per-entry updatedSince watermark feed exists; it renders NOTHING
              today (no fake data) — the prop is the whole reservation. */}
          {scope === "firm" ? recentUpdatesBadge : null}
        </div>
        {/* Round 21: the relationship made explicit — what you record lands
            in the firm diary too. One place to write, two views to read. */}
        <p className="-mt-1 text-2xs text-subtle">
          What you record lands in the firm diary too — no double entry.
        </p>

        <Input
          type="search"
          label="Search diary"
          placeholder="Search title, suit no., lawyer"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
        />

        {query.trim() && !hasResults ? (
          <EmptyState
            icon={<Search className="h-6 w-6 text-slate-400" aria-hidden="true" />}
            title="No results"
            description={`No matters match '${query.trim()}'`}
          />
        ) : null}

        {diary.groups.map((group) => (
          <section key={group.key} aria-label={group.label}>
            <div className="sticky top-0 z-10 -mx-3 mb-2 flex items-center gap-2 border-b border-hairline bg-surface px-3 py-1.5 dark:border-zinc-800 dark:bg-zinc-950">
              <h3 className="text-2xs font-black uppercase tracking-widest text-subtle">
                {/* Today/Tomorrow carry no date in the label — append it. */}
                {group.label === "Today" || group.label === "Tomorrow"
                  ? `${group.label.toUpperCase()} · ${dayLabelOf(group.key)}`
                  : group.label.toUpperCase()}
              </h3>
            </div>
            <div className="space-y-2">
              {group.entries.map((entry) => (
                <DiaryRow
                  key={entry.hearingId}
                  entry={entry}
                  showMoveAction={scope === "firm" && !entry.isMine}
                  showRemoveAction={scope === "mine" && entry.isMine && !entry.viewerOwnsMatter && !entry.hearingId.startsWith(SYNTHESIZED_HEARING_ID_PREFIX)}
                  onOpen={onOpenMatter}
                  onMoveToMyDiary={onMoveToMyDiary}
                  onRemoveFromMyDiary={onRemoveFromMyDiary}
                />
              ))}
            </div>
          </section>
        ))}

        {diary.needsNewDate.length > 0 ? (
          <section aria-label="Needs a new date">
            <div className="sticky top-0 z-10 -mx-3 mb-2 flex items-center gap-2 border-b border-hairline bg-surface px-3 py-1.5 dark:border-zinc-800 dark:bg-zinc-950">
              <h3 className="text-2xs font-black uppercase tracking-widest text-subtle">
                Needs a new date ({diary.needsNewDate.length})
              </h3>
              <Badge tone="warning">Last hearing past</Badge>
            </div>
            <div className="space-y-2">
              {diary.needsNewDate.map((courtMatter) => (
                <DiaryMatterCard
                  key={courtMatter.matter.id}
                  courtMatter={courtMatter}
                  showMoveAction={scope === "firm" && !courtMatter.matter.assignedUsers.includes(viewerId)}
                  userNames={userNames}
                  documentCountByMatter={documentCountByMatter}
                  onOpen={onOpenMatter}
                  onMoveToMyDiary={onMoveToMyDiary}
                />
              ))}
            </div>
          </section>
        ) : null}

        {diary.noDate.length > 0 ? (
          <Accordion type="single">
            <AccordionItem value="no-date" className="rounded-sm border border-hairline bg-white p-2 dark:border-zinc-800 dark:bg-zinc-900">
              <AccordionTrigger className="px-1 text-xs">
                No date recorded ({diary.noDate.length})
              </AccordionTrigger>
              <AccordionContent className="space-y-2">
                {diary.noDate.map((courtMatter) => (
                  <DiaryMatterCard
                    key={courtMatter.matter.id}
                    courtMatter={courtMatter}
                    showMoveAction={false}
                    userNames={userNames}
                    documentCountByMatter={documentCountByMatter}
                    onOpen={onOpenMatter}
                  />
                ))}
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        ) : null}
    </PaneLayout>
  );
};

export default DiaryView;
