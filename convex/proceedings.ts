/**
 * ROUND 1 — Workstream B1: court proceedings — the hearing record and the
 * next-adjourned-date sole writer.
 * ─────────────────────────────────────────────────────────────────────────
 * Before this module, a matter's next court date (`matters.nextAdjournedDate`
 * — the field every reminder, diary, portal deadline and list surface reads)
 * was written from EIGHT client call sites through the GENERIC
 * createItem/updateItem mutations (docs/audit/court-proceedings.md). Nothing
 * recorded what happened in court; nothing was transactional; the
 * endorsement note, the diary row and the field could half-land.
 *
 * `recordProceeding` is now the field's ONLY writer. ONE Convex transaction
 * (all-or-nothing — any validation failure leaves every table untouched):
 *
 *   1. the `proceedings` row      — the hearing record itself;
 *   2. the endorsement note        — a `notePages` row (the jacket content
 *                                    composed deterministically client-side;
 *                                    inserted verbatim, never re-worded);
 *   3. the diary event             — an `events` row for the recorded next
 *                                    date, guarded against duplicates (an
 *                                    active court-type row already on that
 *                                    day is LINKED, never duplicated);
 *   4. the field                    — `matters.nextAdjournedDate` set to the
 *                                    recorded date, or CLEARED ('' — the
 *                                    sitting concluded the matter / sine die);
 *   5. the audit row               — a `firmActivity` entry naming the
 *                                    recording counsel.
 *
 * DETERMINISM (the house rule): the server never composes, re-words or
 * interprets ANY legal content. The endorsement text, the hearing purpose,
 * the appearances line and the event title arrive as client-computed
 * deterministic strings (typed pure functions in courtModeUtils.ts /
 * courtDateSync.ts); this module validates SHAPE (real calendar dates,
 * HH:mm times, bounded lengths) and writes verbatim. Date math is
 * mechanical: the Lagos wall clock (UTC+01:00, fixed — no DST since 1979)
 * anchors every composed instant, mirroring src/utils/lagosDate.ts.
 *
 * SECURITY (server-enforced, never client-trusted):
 *   - identity from the verified bearer sessionToken (requireFirmUser —
 *     the R16 identity rule; caller-supplied emails are ignored);
 *   - firm ownership (the matter must belong to the caller's firm);
 *   - private-matter visibility (loadVisibility — a caller who cannot SEE
 *     the matter cannot RECORD on it; assignees only for private matters);
 *   - shape validation of every date before any write;
 *   - one sitting per matter per day (duplicate diary guard);
 *   - idempotency-key double-submit protection.
 *
 * No money is touched by this module (the money boundary lives in
 * src/utils/money.ts + the kobo tables of Round 2).
 */

import { v } from "convex/values";
import { query, mutation } from "./_generated/server";
import { requireFirmUser } from "./authHelpers";
import { resolveMatterAnyId, insertFirmActivity } from "./matterLifecycle";
import { loadVisibility, filterByMatter } from "./matterVisibility";
import { dispatchWorkflowEvent } from "./workflowEvents";

// ─── Deterministic date helpers (Lagos wall clock — mirrors lagosDate) ──────

const LAGOS_OFFSET_MS = 60 * 60_000; // Africa/Lagos = UTC+01:00, fixed.

/** Today in Lagos as a YYYY-MM-DD day key — the single definition of "now". */
export function lagosTodayDayKey(): string {
  return new Date(Date.now() + LAGOS_OFFSET_MS).toISOString().slice(0, 10);
}

/** HH:mm wall-clock of a stored date string as seen in Lagos, or null —
 * the server mirror of src/utils/lagosDate.ts lagosTimeOf (zone-less ISO
 * values read their literal HH:mm; no time part → null). */
export function lagosTimeOfServer(value?: string | null): string | null {
  const text = String(value || "");
  if (!text || !text.includes("T")) return null;
  if (/(?:Z|[+-]\d{2}:?\d{2})\s*$/i.test(text) === false) {
    const m = /T(\d{2}):(\d{2})/.exec(text);
    return m ? `${m[1]}:${m[2]}` : null;
  }
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return null;
  const shifted = new Date(date.getTime() + LAGOS_OFFSET_MS);
  return `${String(shifted.getUTCHours()).padStart(2, "0")}:${String(shifted.getUTCMinutes()).padStart(2, "0")}`;
}

/** Real-calendar validation of a YYYY-MM-DD day key (a "2026-13-45" fails
 * even though the shape passes — the ROUND 25 discipline). */
export function isRealDayKey(dayKey: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey || "");
  if (!m) return false;
  const probe = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return (
    !Number.isNaN(probe.getTime()) &&
    probe.getFullYear() === Number(m[1]) &&
    probe.getMonth() === Number(m[2]) - 1 &&
    probe.getDate() === Number(m[3])
  );
}

/** HH:mm wall-clock validation. */
export function isValidTimeHHmm(value: string): boolean {
  const m = /^(\d{2}):(\d{2})$/.exec(value || "");
  if (!m) return false;
  return Number(m[1]) <= 23 && Number(m[2]) <= 59;
}

/**
 * THE canonical composer for a timed court-date write: a Lagos wall-clock
 * moment becomes ONE UTC ISO string (the same instant on every device,
 * zero timezone drift) — the server mirror of composeLagosEventDate.
 * Returns the bare day key when the time is absent/invalid (the diary's
 * untimed convention, exactly as the legacy untimed rows are stored).
 */
export function composeLagosInstant(dayKey: string, timeHHmm?: string | null): string {
  const time = timeHHmm && isValidTimeHHmm(timeHHmm) ? timeHHmm : null;
  if (!time) return dayKey;
  return new Date(`${dayKey}T${time}:00+01:00`).toISOString();
}

// ─── Shared shape guards ───────────────────────────────────────────────────

const KIND_SITTING = "sitting";
const KIND_REFIX = "refix";

/** Court-ish event types (the reader-side classifier mirrored from
 * src/utils/courtDateSync.ts isCourtTypeLike — one vocabulary). */
const COURT_TYPE_RE = /court|hearing|mention|trial|arraignment|ruling|adjourn/i;
const isCourtTypeLike = (type?: string | null): boolean =>
  COURT_TYPE_RE.test(type || "");

/** The active court-type events linked to a matter on a day — the duplicate
 * guard's candidate pool (cancelled rows are history, not duplicates). */
async function activeCourtEventsOnDay(
  ctx: any,
  firmId: string,
  matterId: string,
  dayKey: string
): Promise<any[]> {
  const rows = (await ctx.db
    .query("events")
    .withIndex("by_matter", (q: any) => q.eq("matterId", matterId))
    .collect()) as any[];
  return rows.filter(
    (e: any) =>
      String(e.firmId || "") === String(firmId) &&
      e.status !== "Cancelled" &&
      isCourtTypeLike(e.type) &&
      String(e.date || "").slice(0, 10) === dayKey
  );
}

// ─── recordProceeding — the sole writer of matters.nextAdjournedDate ───────

export const recordProceeding = mutation({
  args: {
    /** Bearer session token (R16 identity rule — the only accepted proof). */
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    matterId: v.string(),
    /** 'sitting' (default) — the court met; 'refix' — an administrative
     * date move with no sitting claimed. */
    kind: v.optional(v.string()),
    /** The day the court sat (YYYY-MM-DD, today-or-past). Required for
     * 'sitting'; must be empty for 'refix'. */
    sittingDate: v.optional(v.string()),
    /** The jacketed note content, composed deterministically client-side;
     * inserted VERBATIM (never re-worded server-side). Required. */
    endorsementText: v.string(),
    /** 'endorsement' (default) | 'user' — the notePages type; 'refix' rows
     * record as 'user' case notes, never fake endorsements. */
    noteType: v.optional(v.string()),
    /** The recorded next date (YYYY-MM-DD); ''/null CLEARS the matter's
     * field (the sitting concluded the matter / sine die). */
    nextAdjournedDate: v.optional(v.string()),
    /** HH:mm Lagos wall clock of the recorded next date. */
    nextAdjournedTime: v.optional(v.string()),
    /** Set the matter's field to the recorded date (default true). False =
     * record the proceeding + diary row WITHOUT moving the official field
     * (the Court Mode "record but don't re-point the matter" toggle). */
    updateMatterNextDate: v.optional(v.boolean()),
    /** Hearing purpose label ('Hearing', 'Mention', …). */
    purpose: v.optional(v.string()),
    /** The jacket's Appearances line ('sitting' rows). */
    appearances: v.optional(v.string()),
    /** Create/link the diary row for the recorded next date. */
    addToDiary: v.optional(v.boolean()),
    /** The firm's event-type name (client-resolved, e.g. 'Court Hearing'). */
    eventType: v.optional(v.string()),
    /** Matter-anchored diary title (client-composed convention). */
    eventTitle: v.optional(v.string()),
    /** Which surface recorded it: court_mode | triage | inline_edit |
     * matter_form | event_form | date_sync. */
    source: v.optional(v.string()),
    /** Double-submit guard — client UUID; one row per firm+key. */
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // ── 1. Identity, firm ownership, the matter, visibility ──────────────
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
      throw new Error("Unauthorized. You can only record proceedings on matters in your own firm.");
    }
    const matter = await resolveMatterAnyId(ctx, String(args.firmId), args.matterId);
    if (!matter) {
      throw new Error(`Matter ${args.matterId} not found in this firm.`);
    }
    // Private-matter visibility: a caller who cannot SEE the matter cannot
    // RECORD on it (A1's rule, write-side).
    const scope = await loadVisibility(ctx, auth.user as any, String(args.firmId));
    if (!scope.canSee(matter as any)) {
      throw new Error(
        "This matter is restricted. Only the lawyers assigned to it can record its proceedings."
      );
    }

    const now = new Date().toISOString();
    const today = lagosTodayDayKey();
    const kind = args.kind === KIND_REFIX ? KIND_REFIX : KIND_SITTING;
    const noteType = kind === KIND_REFIX ? "user" : args.noteType === "user" ? "user" : "endorsement";

    // ── 2. Idempotency — a retried double-submit writes nothing ───────────
    if (args.idempotencyKey) {
      const existing = (await ctx.db
        .query("proceedings")
        .withIndex("by_firm_idempotency", (q: any) =>
          q.eq("firmId", String(args.firmId)).eq("idempotencyKey", String(args.idempotencyKey))
        )
        .first()) as any;
      if (existing) {
        return {
          success: true,
          duplicate: true,
          proceedingId: existing._id,
          noteId: existing.endorsementNoteId ?? null,
          eventId: existing.eventId ?? null,
          nextAdjournedDate: existing.nextAdjournedDate ?? "",
        };
      }
    }

    // ── 3. Deterministic shape validation (BEFORE any write) ──────────────
    const endorsementText = String(args.endorsementText || "");
    if (!endorsementText.trim()) {
      throw new Error("The endorsement text is required — a proceeding records what happened in court.");
    }
    if (endorsementText.length > 20000) {
      throw new Error("The endorsement text exceeds the 20,000-character limit.");
    }

    let sittingDay: string | null = null;
    if (kind === KIND_SITTING) {
      // The sitting being recorded is today's unless explicitly backdated
      // (a missed endorsement records with its own sitting day).
      const day = String(args.sittingDate || "") || today;
      if (!isRealDayKey(day)) {
        throw new Error("The sitting date must be a real calendar date (YYYY-MM-DD).");
      }
      if (day > today) {
        throw new Error(
          `The sitting date (${day}) is in the future — a sitting that has not happened cannot be recorded. ` +
          `Today in Lagos is ${today}.`
        );
      }
      sittingDay = day;
    } else if (args.sittingDate) {
      throw new Error("An administrative re-fix claims no sitting date.");
    }

    const nextDate = String(args.nextAdjournedDate || "").slice(0, 10);
    if (nextDate && !isRealDayKey(nextDate)) {
      throw new Error(`The next adjourned date (${nextDate}) is not a real calendar date.`);
    }
    const nextTime = String(args.nextAdjournedTime || "");
    if (nextTime && !isValidTimeHHmm(nextTime)) {
      throw new Error(`The next adjourned time (${nextTime}) must be HH:mm.`);
    }
    const updateField = args.updateMatterNextDate !== false;
    const oldFieldKey = String((matter as any).nextAdjournedDate || "").slice(0, 10);

    // ── 4. The five writes — ONE transaction (any throw rolls back all) ───

    // 4a. The endorsement/case note (notePages — the same row shape the
    // client's handleAddMatterNote writes; the title is composed
    // deterministically from the matter + recording counsel, mirroring
    // buildOutcomePlan's convention).
    const viewerId = String(auth.userId || "");
    const viewerName = String((auth.user as any).name || "");
    const assigned: string[] = (matter as any).assignedUsers || [];
    const isColleaguesMatter = assigned.length > 0 && !assigned.includes(viewerId);
    const noteTitle =
      `${noteType === "endorsement" ? "Endorsement" : "Note"} — ${matter.title || ""}` +
      (isColleaguesMatter ? ` (brief held by ${viewerName})` : "");
    const noteId = await ctx.db.insert("notePages", {
      firmId: String(args.firmId),
      matterId: String(args.matterId),
      title: noteTitle,
      content: endorsementText,
      type: noteType,
      authorId: viewerId,
      userId: viewerId, // legacy field
      createdAt: now,
      updatedAt: now,
    });

    // 4b. The diary row — the FULL Round 54 unified-dates semantics, now
    // enforced IN the transaction (this is where the client-side
    // courtDateSync plumbing is absorbed):
    //   (i)   an ACTIVE court-type row already on the target day → LINKED
    //         (never a second row for the same sitting);
    //   (ii)  the upcoming hearing the field pointed at (active court row
    //         on the OLD date, not in the past) → MOVED in place to the
    //         new date (time preserved unless a new one is given, endDate
    //         duration preserved);
    //   (iii) nothing on the target day → ONE canonical linked row created;
    //   (iv)  CLEARING cancels ONLY a sync-created row (adjournment_sync /
    //         record_proceeding provenance) pointing at the old date in the
    //         future — a real sitting the lawyer scheduled is NEVER touched.
    // No next date (a clear) or addToDiary off → no new row is created.
    let eventId: string | null = null;
    let eventCreated = false;
    let eventMoved = false;
    if (nextDate && args.addToDiary !== false) {
      const existing = await activeCourtEventsOnDay(ctx, String(args.firmId), String(args.matterId), nextDate);
      if (existing.length > 0) {
        eventId = String(existing[0]._id);
      } else {
        // The upcoming hearing the field pointed at — the move candidate
        // (same day as the matter's current nextAdjournedDate, future).
        const allMatter = (await ctx.db
          .query("events")
          .withIndex("by_matter", (q: any) => q.eq("matterId", String(args.matterId)))
          .collect()) as any[];
        const moveCandidate = allMatter.find(
          (e: any) =>
            String(e.firmId || "") === String(args.firmId) &&
            e.status !== "Cancelled" &&
            isCourtTypeLike(e.type) &&
            oldFieldKey &&
            String(e.date || "").slice(0, 10) === oldFieldKey &&
            String(e.date || "").slice(0, 10) >= today
        );
        if (moveCandidate) {
          const preservedTime = nextTime || lagosTimeOfServer(String(moveCandidate.date || "")) || "09:00";
          const newInstant = composeLagosInstant(nextDate, preservedTime);
          const patch: Record<string, unknown> = {
            date: newInstant,
            updatedAt: now,
          };
          const oldInstant = new Date(String(moveCandidate.date || "")).getTime();
          const oldEnd = new Date(String(moveCandidate.endDate || "")).getTime();
          if (Number.isFinite(oldInstant) && Number.isFinite(oldEnd) && oldEnd > oldInstant) {
            const durationMs = oldEnd - oldInstant;
            const newMs = new Date(newInstant).getTime();
            if (Number.isFinite(newMs)) {
              patch.endDate = new Date(newMs + durationMs).toISOString();
            }
          }
          await ctx.db.patch(moveCandidate._id, patch);
          eventId = String(moveCandidate._id);
          eventMoved = true;
        } else {
          const eventDate = composeLagosInstant(nextDate, nextTime || "09:00");
          eventId = await ctx.db.insert("events", {
            firmId: String(args.firmId),
            title:
              args.eventTitle ||
              `${matter.title || "Matter"} — ${args.purpose || "Next Hearing"}`,
            description:
              "Next court date for this matter — recorded with its proceeding.",
            matterId: String(args.matterId),
            matterTitle: (matter as any).title || undefined,
            type: args.eventType || "Court Hearing",
            date: eventDate,
            endDate: new Date(new Date(eventDate).getTime() + 60 * 60_000).toISOString(),
            status: "Active",
            court: (matter as any).court || undefined,
            judicialDivision: (matter as any).judicialDivision || undefined,
            assignedUsers: assigned.length > 0 ? assigned : [viewerId],
            createdAt: now,
            updatedAt: now,
            // Provenance: created by the proceedings transaction (the Round 54
            // adjournment_sync convention's successor on this path).
            source: "record_proceeding",
            courtModeEligible: true,
          });
          eventCreated = true;
          // Workflow Intelligence: this calendar event was previously a
          // SILENT insert — it bypassed createItem's event_created hook, so
          // Automation Studio "Court Hearing Prep"-style rules never fired
          // for hearing dates recorded through the proceedings flow. Emit
          // the same event through the backbone (ledger + rules). Non-blocking.
          try {
            await dispatchWorkflowEvent(ctx, {
              firmId: String(args.firmId),
              type: "event_created",
              entityType: "event",
              entityId: String(eventId),
              title: args.eventTitle || `${matter.title || "Matter"} — ${args.purpose || "Next Hearing"}`,
              detail: String(args.eventType || "Court Hearing"),
              ruleEvent: {
                triggerType: "event_created",
                value: args.eventType || "Court Hearing",
                entityId: String(eventId),
                event: {
                  title: args.eventTitle || `${matter.title || "Matter"} — ${args.purpose || "Next Hearing"}`,
                  type: args.eventType || "Court Hearing",
                  matterId: String(args.matterId),
                },
              },
            });
          } catch (evtErr: any) {
            console.warn("[recordProceeding] event_created dispatch failed (non-blocking):", evtErr?.message);
          }
        }
      }
    } else if (!nextDate && updateField) {
      // CLEARED — cancel ONLY the sync-created ghost (never a real sitting).
      const allMatter = (await ctx.db
        .query("events")
        .withIndex("by_matter", (q: any) => q.eq("matterId", String(args.matterId)))
        .collect()) as any[];
      const ghost = allMatter.find(
        (e: any) =>
          String(e.firmId || "") === String(args.firmId) &&
          e.status !== "Cancelled" &&
          (String(e.source || "") === "adjournment_sync" ||
            String(e.source || "") === "record_proceeding") &&
          oldFieldKey &&
          String(e.date || "").slice(0, 10) === oldFieldKey &&
          String(e.date || "").slice(0, 10) >= today
      );
      if (ghost) {
        await ctx.db.patch(ghost._id, { status: "Cancelled", updatedAt: now });
      }
    }

    // 4c. The proceedings row — the hearing record itself.
    const proceedingId = await ctx.db.insert("proceedings", {
      firmId: String(args.firmId),
      matterId: String(args.matterId),
      kind,
      sittingDate: sittingDay,
      recordedAt: now,
      endorsementNoteId: noteId,
      eventId,
      nextAdjournedDate: nextDate,
      nextAdjournedTime: nextTime || null,
      purpose: args.purpose || null,
      appearances: args.appearances || null,
      court: (matter as any).court || null,
      judicialDivision: (matter as any).judicialDivision || null,
      judge: (matter as any).presidingJudge || null,
      source: args.source || null,
      recordedById: viewerId,
      recordedByName: viewerName,
      idempotencyKey: args.idempotencyKey || null,
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
    });

    // 4d. THE field — this transaction is its only writer (unless the
    // caller explicitly records without re-pointing the matter).
    if (updateField) {
      await ctx.db.patch(matter._id, {
        nextAdjournedDate: nextDate,
        updatedAt: now,
      });
    }

    // 4e. The audit row.
    try {
      await insertFirmActivity(ctx, {
        firmId: String(args.firmId),
        userId: viewerId,
        userName: viewerName,
        action:
          kind === KIND_SITTING
            ? "Recorded a court proceeding"
            : "Re-fixed the next court date",
        targetType: "Matter",
        targetId: String((matter as any).id || matter._id),
        targetName: (matter as any).title || "",
        matterId: String(args.matterId),
        metadata: {
          kind,
          sittingDate: sittingDay,
          nextAdjournedDate: nextDate,
          cleared: !nextDate,
          fieldUpdated: updateField,
          source: args.source || null,
          eventCreated,
          eventMoved,
        },
      });
    } catch {
      // The audit insert is the one non-blocking write: the four substance
      // rows above are the transaction; a failed audit trail entry must not
      // un-record a sitting that landed (it is retried by the next activity).
    }

    return {
      success: true,
      duplicate: false,
      proceedingId,
      noteId,
      eventId,
      eventCreated,
      eventMoved,
      fieldUpdated: updateField,
      nextAdjournedDate: nextDate,
    };
  },
});

// ─── getProceedingsForMatter — the visibility-filtered read ────────────────

export const getProceedingsForMatter = query({
  args: {
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    matterId: v.string(),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
      throw new Error("Unauthorized. You can only read proceedings for matters in your own firm.");
    }
    const matter = await resolveMatterAnyId(ctx, String(args.firmId), args.matterId);
    if (!matter) return { proceedings: [], overflow: false };

    const scope = await loadVisibility(ctx, auth.user as any, String(args.firmId));
    if (!scope.canSee(matter as any)) {
      // Same advisory as the A2 conflict surface: never confirm the matter
      // exists to a caller who cannot see it.
      return { proceedings: [], overflow: false };
    }

    // Both matter-id conventions are seeked (the app surfaces pass the
    // legacy custom UUID; older rows may reference the Convex _id).
    const seek = async (convention: string) =>
      (await ctx.db
        .query("proceedings")
        .withIndex("by_matter", (q: any) => q.eq("matterId", convention))
        .take(501)) as any[];

    const rows = await seek(String(args.matterId));
    const canonical = String(matter._id);
    if (canonical && canonical !== String(args.matterId)) {
      const also = await seek(canonical);
      const seen = new Set(rows.map((r: any) => String(r._id)));
      for (const r of also) if (!seen.has(String(r._id))) rows.push(r);
    }

    // Non-silent truncation (the A3 discipline): probe row 501 → marker.
    const overflow = rows.length > 500;
    const capped = overflow ? rows.slice(0, 500) : rows;

    // Deterministic timeline order: sittings by the day the court sat;
    // re-fixes (no sitting) by the day they were recorded. Newest first.
    const dayOf = (r: any): string => String(r.sittingDate || String(r.recordedAt || "").slice(0, 10));
    capped.sort((a: any, b: any) => {
      const da = dayOf(a);
      const db = dayOf(b);
      if (da !== db) return da < db ? 1 : -1;
      return String(b.recordedAt || "") < String(a.recordedAt || "") ? -1 : 1;
    });

    // A1's linked-row rule: drop proceedings rows only when their matter
    // reference names a hidden private matter (defence-in-depth — the
    // canSee gate above already handled the caller/matter pair).
    const visible = filterByMatter(capped, scope, (r: any) => r.matterId);

    return { proceedings: visible, overflow };
  },
});
