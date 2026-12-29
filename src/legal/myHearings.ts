/**
 * myHearings — PHASE 3.5: the ONE definition of "my hearing".
 *
 * Phase 0's D5 audit found that Ask and Court Mode disagreed about "my court
 * dates" — and worse, that Ask had no ownership predicate at all: its roll call
 * listed every active matter in the firm regardless of the viewer. Court Mode
 * had the real rule (the viewer is on the matter, or is an assignee of the
 * hearing event, or created it).
 *
 * That rule is extracted here as a pure selector so both surfaces read the SAME
 * code. Court Mode's diary keeps its own grouping; Ask's roll call gains an
 * honest "MY HEARINGS" line built from this selector. Neither duplicates the
 * predicate any more.
 *
 * Pure: no React, no Convex. Day keys use the repo's Lagos anchor.
 */

import { lagosDayKeyOf } from '../utils/lagosDate';

/** The minimum an event must carry to be tested. */
export interface HearingLike {
    id: string;
    matterId?: string | null;
    assignedUsers?: (string | null)[] | null;
    created_by?: string | null;
    date: string;
}

/** The minimum a matter must carry to be tested. */
export interface HearingMatterLike {
    id: string;
    assignedUsers?: (string | null)[] | null;
}

/**
 * The ownership rule, in one place: the viewer is on the matter's team, or is
 * an assignee of this hearing's event, or created the event. This is exactly the
 * rule Court Mode's My-diary already applied (rounds 37, 54, 55).
 */
export function ownsHearing(
    event: HearingLike,
    matter: HearingMatterLike | undefined,
    viewerId: string,
): boolean {
    const id = String(viewerId || '');
    if (!id) return false;
    if (matter && (matter.assignedUsers || []).includes(id)) return true;
    if ((event.assignedUsers || []).includes(id)) return true;
    return String(event.created_by || '') === id;
}

export interface HearingWindow {
    /** Inclusive Lagos day key. Defaults to today. */
    fromDayKey?: string;
    /** Inclusive Lagos day key; omit for no upper bound. */
    toDayKey?: string | null;
}

/**
 * The caller's OWN hearings within a Lagos day-key window, earliest first.
 *
 * The window is expressed in day keys so a hearing at 23:30 Lagos lands on the
 * same day on every device. Visibility is NOT applied here — callers must pass
 * only the matters and events the caller may see (the private-matter helper
 * runs upstream, as it does everywhere else).
 */
export function selectMyHearings<T extends HearingLike>(
    events: readonly T[],
    matters: readonly HearingMatterLike[],
    user: { id: string },
    window: HearingWindow = {},
    nowMs: number = Date.now(),
): T[] {
    const viewerId = String(user?.id || '');
    if (!viewerId) return [];
    const fromKey = window.fromDayKey || lagosDayKeyOf(new Date(nowMs));
    const toKey = window.toDayKey || null;

    const matterById = new Map(matters.map((m) => [String(m.id), m]));
    const out: T[] = [];
    for (const event of events) {
        if (!event || !event.date) continue;
        const dayKey = lagosDayKeyOf(event.date);
        if (!dayKey) continue; // an unparseable date is never a "my hearing"
        if (fromKey && dayKey < fromKey) continue;
        if (toKey && dayKey > toKey) continue;
        const matter = event.matterId ? matterById.get(String(event.matterId)) : undefined;
        if (!ownsHearing(event, matter, viewerId)) continue;
        out.push(event);
    }
    // Earliest first — the order a diary reads.
    return out.sort((a, b) => String(lagosDayKeyOf(a.date)).localeCompare(String(lagosDayKeyOf(b.date))));
}
