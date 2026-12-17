/**
 * Round 19/21/22 — Court Mode matter briefing: title + copyable suit
 * number, court line, responsible lawyers, the NEXT DATE card
 * (inline-editable — NextDateEditor), the matter-scoped mini-calendar,
 * the saved endorsement (EndorsementEditor), accordions, and the Record
 * dock — a PaneLayout dock SIBLING after the scroller since the
 * 2026-11-29 APK layout round (sticky-in-scroller painted content below
 * the dock). Empty fields HIDDEN. ROUND 25: `safeDayKeyOf` +
 * `calendarFocusDayKey` (diary auto-jump for confirmed dates).
 * ROUND 57 (owner spec 2026-12-09): the dock button reads "Record" (not
 * "Record outcome"), and the details card carries the appeal chain —
 * the Appeal No plus one-tap moves between the originating matter, the
 * Court of Appeal matter and any Supreme Court matter.
 */
import PaneLayout from "../PaneLayout";
import React, { useMemo, useState } from "react";
import { Badge, Button, SectionErrorBoundary } from "../../ui";
import type { CalendarEvent, Document, Matter, NotePage } from "../../../types";
import type { CourtMatter } from "../courtModeUtils";
import { canSeeMatter, endorsementOrderMs, SYNTHESIZED_HEARING_ID_PREFIX } from "../courtModeUtils";
// ROUND 57 (appeals chunk): the appeal chain shown on the briefing card —
// Appeal No, on-appeal marker and the one-tap tier chips.
import { appealChainOf, appealChipTier, appealChipIdentifier, appealWhoLabel, isOnAppeal } from "../../../utils/matterAppeals";
// ROUND 1 — C4: the matter's orders on the briefing card — active order
// deadline chips (the drawer's compact read of the Court Orders card).
import { useCourtOrders } from "../../../hooks/useCourtOrders";
import { orderDaysUntilDeadline } from "../../../../convex/legalCourtReminderLogic";
// PHASE C (ALOA audit §6/§175, 2026-12-17): the respondent's CPR response
// clock — computed by the SAME engine the document detail view uses
// (computeServiceDeadlines), surfaced on the briefing so a lawyer in Court
// Mode finally sees the single most litigation-relevant fact the app can
// compute. Read-only, verified windows only.
import { computeServiceDeadlines, isCriminalProcess } from "../../../legal/cprWindows";
import { copyToClipboard } from "../../../utils/clipboard";
import { useUI } from "../../../contexts/UIContext";
import { formatDayKeyLong, safeDayKeyOf, timeLabelOf } from "./format";
import { NextDateEditor } from "./NextDateEditor";
import { EndorsementEditor } from "./EndorsementEditor";
import { BriefingAccordions } from "./BriefingAccordions";
import { MiniCalendar } from "./MiniCalendar";
// ROUND 54 (owner spec 2026-12-07, capture chunk): the courtroom capture —
// camera/attach → PDF → immediate archive to this matter's documents.
import { CourtCaptureBar } from "./CourtCaptureBar";

interface MatterBriefingProps {
  matter: Matter;
  courtMatter: CourtMatter;
  notes: NotePage[];
  documents: Document[];
  events: CalendarEvent[];
  matters: Matter[];
  nonCourtEvents: CalendarEvent[];
  /** ROUND 37 (owner spec 2026-11-30): the firm's custom event types —
   *  name → colour drives the mini-calendar's per-type indicator dots
   *  (the exact Dashboard grammar). */
  eventTypes?: { name?: string; color?: string }[];
  /** ROUND 37: Atrium lease-expiry automations — surfaced on the
   *  mini-calendar dots with their own distinct colour so property dates
   *  read alongside court and diary items. */
  atriumEvents?: CalendarEvent[];
  viewerId: string;
  userNames: Record<string, string>;
  today: string;
  captureBusy: boolean;
  headingRef: React.RefObject<HTMLHeadingElement>;
  onOpenCompose: () => void;
  onOpenDocument: (documentId: string) => void;
  onViewAllNotes: () => void;
  onAddCourtDetails: () => void;
  /** ROUND 57 (appeals chunk): one-tap navigation along the appeal chain —
   * opens another linked matter's briefing inside Court Mode. */
  onOpenMatter?: (matterId: string) => void;
  onUseDate: (dateISO: string) => void;
  /** ROUND 25: the diary calendar jumps to this month/date and selects it
   *  (set when a dictated date is confirmed or a NEXT DATE edit commits). */
  calendarFocusDayKey?: string | null;
  /** ROUND 25: bubble a committed NEXT DATE edit up to the diary focus. */
  onCalendarFocus?: (dayKey: string) => void;
}

export const MatterBriefing: React.FC<MatterBriefingProps> = ({
  matter,
  courtMatter,
  notes,
  documents,
  events,
  matters,
  nonCourtEvents,
  eventTypes,
  atriumEvents,
  viewerId,
  userNames,
  today,
  captureBusy,
  headingRef,
  onOpenCompose,
  onOpenDocument,
  onViewAllNotes,
  onAddCourtDetails,
  onOpenMatter,
  onUseDate,
  calendarFocusDayKey,
  onCalendarFocus,
}) => {
  const { addToast } = useUI();
  // ROUND 1 — C4: the matter's orders (the compact drawer read — status +
  // deadline chips only; the full timeline lives on the matter detail card).
  // `today` is the prop day key — the same wall-clock definition.
  const { orders } = useCourtOrders(matter.id);
  const activeOrders = orders.filter((o) => (o.status || "active") === "active");
  // PHASE C — the response clock: the LATEST service event on the matter's
  // originating processes drives the CPR windows; verified windows only (an
  // unprofiled court yields nothing — the honest no-coverage behaviour,
  // same as the document detail view), criminal instruments yield nothing.
  const responseClock = useMemo(() => {
    let latest: { date: string; instrument: string } | null = null;
    for (const document of documents) {
      const events = (document as { serviceEvents?: Array<{ date: string }> }).serviceEvents || [];
      const instrument = String(
        (document as { processType?: string }).processType ||
        (matter as { originatingProcess?: string }).originatingProcess || "",
      );
      for (const serviceEvent of events) {
        if (!serviceEvent?.date) continue;
        if (!latest || serviceEvent.date > latest.date) {
          latest = { date: serviceEvent.date, instrument };
        }
      }
    }
    if (!latest || isCriminalProcess(latest.instrument)) return [] as ReturnType<typeof computeServiceDeadlines>;
    try {
      return computeServiceDeadlines({
        court: matter.court,
        fromDate: latest.date,
        originatingProcess: latest.instrument,
      });
    } catch {
      return [] as ReturnType<typeof computeServiceDeadlines>;
    }
  }, [documents, matter.court, (matter as { originatingProcess?: string }).originatingProcess]);
  // ROUND 23: "No next date recorded." opens the SAME inline editor directly
  // — one press, no round-trip through Record outcome.
  const [settingNextDate, setSettingNextDate] = useState(false);

  const handleCopySuit = async (suitNumber: string) => {
    const copied = await copyToClipboard(suitNumber);
    if (copied) addToast("Suit number copied", { type: "success" });
    else addToast("Could not copy the suit number.", { type: "error" });
  };

  const isMine = (matter.assignedUsers || []).includes(viewerId);
  // ROUND 23: chronological by the SITTING date (the jacket's Date line) so a
  // backdated record slots into order; endorsements and plain notes stay
  // DISTINCT lists — never an awkward "and notes" label.
  const endorsements = notes
    .filter((note) => note.type === "endorsement" && !note.archivedAt)
    .sort((left, right) => endorsementOrderMs(right) - endorsementOrderMs(left) || right.id.localeCompare(left.id));
  const lastEndorsement = endorsements[0] || null;
  const previousEndorsements = endorsements.slice(1);
  const plainNotes = notes.filter((note) => note.type !== "endorsement" && !note.archivedAt);

  const nextHearing = courtMatter.upcomingHearings[0] || null;
  const responsibleNames = (matter.assignedUsers || []).map((id) => userNames[id] ?? id);
  const courtLine = [matter.court, matter.judicialDivision, matter.courtRoom].filter(Boolean).join(" · ");

  // Round 21 — the mini-calendar's clash surface. ROUND 37 (owner spec
  // 2026-11-30): the surface now mirrors the Dashboard calendar — EVERY
  // visible non-cancelled diary item feeds the dots (hearings, mentions,
  // meetings, deadlines, internal items), each carrying its EVENT-TYPE
  // colour, plus the Atrium lease-expiry automations with their own
  // distinct orange. The My|Firm scope toggle still filters attendance.
  const typeColorByName = useMemo(() => {
    const map = new Map<string, string | undefined>();
    for (const type of eventTypes || []) {
      if (type?.name) map.set(type.name, type.color);
    }
    return map;
  }, [eventTypes]);
  const calendarEntries = useMemo(
    () =>
      [...(atriumEvents || []), ...events]
        .filter((event) => event.status !== "Cancelled")
        // ROUND 54 (unified dates + privacy chunk): STRICT hiding — an event
        // linked to a matter the viewer cannot see (private, not assigned)
        // never dots the CHECK DATES surface, not even as an anonymous mark.
        .filter((event) => {
          if (!event.matterId) return true;
          const eventMatter = matters.find((candidate) => candidate.id === event.matterId);
          return eventMatter ? canSeeMatter(eventMatter, viewerId) : true;
        })
        .map((event) => {
          const eventMatter = matters.find((candidate) => candidate.id === event.matterId);
          const eventAssignees = event.assignedUsers || [];
          const isAtriumAuto = (event as { source?: string }).source === "atrium_auto";
          return {
            eventId: event.id,
            matterId: event.matterId || "",
            matterTitle: eventMatter?.title || event.title || "Court item",
            suitNumber: eventMatter?.suitNumber,
            court: eventMatter?.court,
            purpose: event.type || "Hearing",
            date: event.date,
            attendeeIds: eventAssignees.length > 0 ? eventAssignees : (eventMatter?.assignedUsers || []),
            // ROUND 48 (CHECK DATES §1): the matter's own roster — an
            // independent My-diary match when the event's assignees name
            // other counsel (the viewer is responsible for the MATTER).
            matterAssignedIds: eventMatter?.assignedUsers || [],
            eventTypeColor: isAtriumAuto ? "orange" : typeColorByName.get(event.type),
            createdById: (event as { created_by?: string }).created_by,
          };
        }),
    [atriumEvents, events, matters, typeColorByName, viewerId],
  );

  return (
    <PaneLayout
      scrollerProbe="court-scroller"
      dockProbe="court-dock"
      bodyClassName="space-y-4 px-3 pb-3 pt-3"
      dock={
        <Button variant="primary" size="lg" type="button" fullWidth minTouchTarget onClick={onOpenCompose}>
          Record
        </Button>
      }
    >
        <SectionErrorBoundary sectionName="Matter details">
          <div className="rounded-md border border-hairline bg-white p-3 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-start justify-between gap-2">
              <h2 ref={headingRef} tabIndex={-1} className="min-w-0 flex-1 break-words text-base font-extrabold leading-snug text-strong">
                {matter.title}
              </h2>
              {matter.suitNumber ? (
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  className="flex-shrink-0"
                  onClick={() => void handleCopySuit(matter.suitNumber || "")}
                >
                  Copy
                </Button>
              ) : null}
            </div>
            {matter.suitNumber || matter.referenceNumber ? (
              <p className="mt-1 break-words text-sm font-semibold text-body">
                {[matter.suitNumber, matter.referenceNumber ? `Ref ${matter.referenceNumber}` : ""].filter(Boolean).join(" · ")}
              </p>
            ) : null}
            {matter.appealNumber ? (
              <p className="mt-1 break-words text-sm font-semibold text-body">Appeal No: {matter.appealNumber}</p>
            ) : null}
            {isOnAppeal(matter, matters) ? (
              <p className="mt-1 text-xs font-bold text-amber-800 dark:text-amber-300">
                On appeal{matter.whoAppealed ? ` — ${appealWhoLabel(matter.whoAppealed).toLowerCase()}` : ""}
              </p>
            ) : null}
            {courtLine ? (
              <p className="mt-1 break-words text-sm text-body">{courtLine}</p>
            ) : (
              <Button variant="ghost" size="sm" type="button" className="mt-1 -ml-2" onClick={onAddCourtDetails}>
                Add court details
              </Button>
            )}
            {matter.presidingJudge ? <p className="mt-1 break-words text-sm text-body">{matter.presidingJudge}</p> : null}
            {(() => {
              // ROUND 57 (appeals chunk): the appeal chain on the briefing
              // card — one-tap moves between the originating matter, the
              // Court of Appeal matter and any Supreme Court matter.
              // CONTAINMENT (UI polish round): the row and every chip carry
              // min-w-0 + max-w-full and the chips wrap/truncate INSIDE the
              // pill — a long tier label (“COURT OF APPEAL”) never clips its
              // first letter on the drawer's left edge or spills past the
              // card's right edge in the narrow ALOA pullout drawer.
              const chain = appealChainOf(matter, matters);
              if (chain.length === 0 || !onOpenMatter) return null;
              return (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
                  <span className="text-2xs font-black uppercase tracking-widest text-subtle mr-0.5">Appeal chain</span>
                  {chain.map((chainMatter, index) => (
                    <React.Fragment key={chainMatter.id}>
                      {index > 0 ? <span className="text-xs text-subtle" aria-hidden="true">→</span> : null}
                      <Button
                        variant="ghost"
                        size="sm"
                        type="button"
                        disabled={chainMatter.id === matter.id}
                        onClick={() => chainMatter.id !== matter.id && onOpenMatter(chainMatter.id)}
                        title={chainMatter.title}
                        // 2026-12-16 (owner brief §3): px-3 py-1.5 — the pill is a ~30px touch target.
                        className={`inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-full border px-3 py-1.5 text-2xs font-semibold transition-colors ${
                          chainMatter.id === matter.id
                            ? "border-primary-300 bg-primary-50 text-primary-700 dark:border-primary-700 dark:bg-primary-900/30 dark:text-primary-300"
                            : "border-slate-200 bg-white text-slate-700 hover:border-primary-300 hover:text-primary-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:text-primary-300"
                        }`}
                      >
                        {/* UI polish (owner spec): the clean court rung + identifier
                            — 'High Court · LSD/54321/2026', 'Court of Appeal ·
                            CA/LAG/CV/1206/2026'; the matter title lives on the
                            tooltip, never repeated inside the pill. */}
                        <span className="min-w-0 max-w-full break-words font-black opacity-80">{appealChipTier(chainMatter)}</span>
                        {appealChipIdentifier(chainMatter) ? (
                          <>
                            <span className="shrink-0 opacity-40" aria-hidden="true">·</span>
                            <span className="min-w-0 max-w-full break-words font-mono opacity-75">{appealChipIdentifier(chainMatter)}</span>
                          </>
                        ) : null}
                      </Button>
                    </React.Fragment>
                  ))}
                </div>
              );
            })()}
            {responsibleNames.length ? (
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <p className="text-sm text-body">Responsible: {responsibleNames.join(", ")}</p>
                {/* ROUND 54 (owner spec 2026-12-07): the real moniker replaces
                    the old anonymous "Colleague's matter" badge — the lead's
                    initials (e.g. "CU" for Chigozie Ubah), full names on hover. */}
                {!isMine ? (
                  <Badge tone="info" title={responsibleNames.join(", ")}>
                    {(responsibleNames[0] || "")
                      .split(/\s+/)
                      .filter(Boolean)
                      .slice(0, 2)
                      .map((part) => part[0]?.toUpperCase())
                      .join("") || "—"}
                  </Badge>
                ) : null}
              </div>
            ) : null}
            {/* ROUND 1 — C4: the matter's ACTIVE orders — the compact drawer
                read (status + deadline chips only; the full timeline and the
                transitions live on the matter detail's Court Orders card).
                Containment grammar follows the appeal chips: min-w-0 +
                max-w-full, wrapping INSIDE the card, never clipping or
                spilling past the drawer's edges. */}
            {activeOrders.length > 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
                <span className="text-2xs font-black uppercase tracking-widest text-subtle mr-0.5">Orders</span>
                {activeOrders.slice(0, 4).map((order) => {
                  const deadline = String(order.complianceDeadline || "").slice(0, 10);
                  const days = deadline
                    ? orderDaysUntilDeadline(deadline, today)
                    : Number.NaN;
                  const label = deadline
                    ? Number.isNaN(days)
                      ? "deadline set"
                      : days < 0
                        ? `overdue ${Math.abs(days) === 1 ? "1 day" : `${Math.abs(days)} days`}`
                        : days === 0
                          ? "due today"
                          : `${days} days`
                    : "no deadline";
                  const tone = !deadline || Number.isNaN(days) ? "neutral" : days <= 0 ? "danger" : "info";
                  return (
                    <span
                      key={String(order._id)}
                      className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1 gap-y-0.5 rounded-full border px-2 py-0.5 text-2xs font-semibold min-w-0 max-w-full break-words"
                      title={`${order.orderType || "Order"} made ${order.madeOn || ""} — ${(order.description || "").split("\n")[0] || "recorded order"}`}
                    >
                      <span className="font-bold">{order.orderType || "Order"}</span>
                      <Badge tone={tone as "danger" | "info" | "neutral"} size="xs">{label}</Badge>
                    </span>
                  );
                })}
                {activeOrders.length > 4 ? (
                  <span className="text-2xs text-subtle">+{activeOrders.length - 4} more</span>
                ) : null}
              </div>
            ) : null}
            {/* PHASE C (audit §175) — the CPR RESPONSE CLOCK: the respondent's
                filing windows computed from the latest service event under
                the matter's court rules. Verified windows only — nothing
                renders for unprofiled courts (no invented deadlines). */}
            {responseClock.length > 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
                <span className="text-2xs font-black uppercase tracking-widest text-subtle mr-0.5">Response clock</span>
                {responseClock.slice(0, 3).map((deadline) => {
                  const due = String(deadline.dueDate || "").slice(0, 10);
                  const days = due ? orderDaysUntilDeadline(due, today) : Number.NaN;
                  const label = Number.isNaN(days)
                    ? due
                    : days < 0
                      ? `overdue ${Math.abs(days) === 1 ? "1 day" : `${Math.abs(days)} days`}`
                      : days === 0
                        ? "due today"
                        : `${days} days`;
                  const tone = days <= 0 ? "danger" : "info";
                  return (
                    <span
                      key={deadline.window.id}
                      className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1 gap-y-0.5 rounded-full border px-2 py-0.5 text-2xs font-semibold break-words"
                      title={`${deadline.window.citation} — ${deadline.note}`}
                    >
                      <span className="font-bold">{deadline.window.action}</span>
                      <Badge tone={tone as "danger" | "info"} size="xs">{label}</Badge>
                    </span>
                  );
                })}
              </div>
            ) : null}
            {matter.opposingCounsel ? <p className="mt-1 break-words text-sm text-body">Opposing counsel: {matter.opposingCounsel}</p> : null}
          </div>
        </SectionErrorBoundary>

        <SectionErrorBoundary sectionName="Next date">
          {nextHearing || settingNextDate ? (
            <NextDateEditor
              matter={matter}
              hearing={nextHearing || { id: `${SYNTHESIZED_HEARING_ID_PREFIX}${matter.id}`, date: "", title: "Next adjourned date" }}
              events={events}
              matters={matters}
              viewerId={viewerId}
              userNames={userNames}
              today={today}
              captureBusy={captureBusy}
              onDateSet={onCalendarFocus}
            />
          ) : (
            /* ROUND 23 (owner spec §5): setting the next date is one direct
             * press from the empty state — no round-trip through Record
             * outcome, no awkward loop when an endorsement already exists. */
            <div className="flex items-center justify-between gap-2 rounded-md border border-dashed border-edge bg-surface-2 p-3">
              <p className="text-sm text-body">No next date recorded.</p>
              <Button
                variant="secondary"
                size="sm"
                type="button"
                disabled={captureBusy}
                onClick={() => setSettingNextDate(true)}
              >
                Set next date
              </Button>
            </div>
          )}
          {courtMatter.upcomingHearings.length > 1 ? (
            <div className="mt-2 space-y-1.5">
              <p className="text-2xs font-black uppercase tracking-widest text-subtle">
                Upcoming ({courtMatter.upcomingHearings.length - 1})
              </p>
              {courtMatter.upcomingHearings.slice(1).map((hearing) => (
                <p key={hearing.id} className="flex items-baseline gap-2 text-sm">
                  <span className="font-semibold">{formatDayKeyLong(safeDayKeyOf(hearing.date) ?? "")}</span>
                  {timeLabelOf(hearing.date) ? <span className="text-body">{timeLabelOf(hearing.date)}</span> : null}
                </p>
              ))}
            </div>
          ) : null}
        </SectionErrorBoundary>

        <SectionErrorBoundary sectionName="Check dates">
          <MiniCalendar
            entries={calendarEntries}
            matterId={matter.id}
            today={today}
            onUseDate={onUseDate}
            captureBusy={captureBusy}
            viewerId={viewerId}
            focusDayKey={calendarFocusDayKey}
          />
        </SectionErrorBoundary>

        {/* ROUND 54 (capture chunk): camera/attach → PDF → immediate archive
            to THIS matter's documents; offline captures park and replay. */}
        <SectionErrorBoundary sectionName="Courtroom capture">
          <CourtCaptureBar matter={matter} />
        </SectionErrorBoundary>

        {lastEndorsement ? (
          <EndorsementEditor note={lastEndorsement} matter={matter} captureBusy={captureBusy} />
        ) : null}

        <BriefingAccordions
          previousEndorsements={previousEndorsements}
          plainNotes={plainNotes}
          documents={documents}
          nonCourtEvents={nonCourtEvents}
          captureBusy={captureBusy}
          onViewAllNotes={onViewAllNotes}
          onOpenDocument={onOpenDocument}
        />
    </PaneLayout>
  );
};

export default MatterBriefing;
