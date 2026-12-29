/**
 * conversationGrouping — PHASE 1 pure grouping for the ALOA history sidebar.
 *
 * No React, no Convex imports: unit-testable under Node. The sidebar feeds the
 * rows the reactive `getAloaConversations` query returns plus a live
 * matter-title lookup, and gets back ordered, renderable sections:
 *
 *   1. `Pinned` — the user's pinned threads, newest first.
 *   2. One section PER MATTER a thread is bound to, ordered by the newest
 *      thread in each. The header is the LIVE matter title when the firm's
 *      records still hold it, otherwise the stored copy marked unavailable —
 *      a stale display string never impersonates a live record.
 *   3. `General` — every unbound thread, in Africa/Lagos day buckets
 *      `Today` / `Yesterday` / `This week` / `Earlier`.
 *
 * A row appears in exactly ONE section. Archived rows are excluded here — the
 * sidebar's "Archived" toggle renders them on their own flat list.
 *
 * Day buckets use the repo's single Lagos anchor (`src/utils/lagosDate.ts`),
 * so a thread started at 23:30 Lagos lands on the same day on every device.
 */

import { lagosDayKeyOf } from '../../utils/lagosDate';

/** The minimum a row must carry to be grouped. Every Phase 1 field is
 *  optional, so pre-phase rows group as plain general threads. */
export interface ConversationRowLike {
    _id: string;
    title?: string;
    updatedAt?: number;
    pinned?: boolean;
    archivedAt?: number;
    matterId?: string;
    matterTitle?: string;
    preview?: string;
    kind?: string;
}

export interface GroupConversationsOptions {
    /** Case-insensitive substring over title, matterTitle and preview. */
    query?: string;
    /** Live matter titles by id, from the caller's VISIBLE matter set. */
    matterTitleById?: Record<string, string | null | undefined>;
}

export type ConversationSectionKind = 'pinned' | 'matter' | 'day';

export interface ConversationSection {
    /** Stable section id — `pinned`, `matter:<matterId>`, or `day:<bucket>`. */
    id: string;
    kind: ConversationSectionKind;
    title: string;
    rows: ConversationRowLike[];
    /** Set on matter sections. */
    matterId?: string;
    /** True when the matter is not in the caller's visible set. */
    matterUnavailable?: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The Lagos day bucket a row's updatedAt falls into. */
export function dayBucketOf(updatedAt: number | undefined, nowMs: number): 'today' | 'yesterday' | 'this_week' | 'earlier' {
    const dayKey = lagosDayKeyOf(new Date(Number(updatedAt) || 0));
    if (!dayKey) return 'earlier';
    const todayKey = lagosDayKeyOf(new Date(nowMs));
    const yesterdayKey = lagosDayKeyOf(new Date(nowMs - DAY_MS));
    // Six days back: the "this week" floor (today and yesterday excluded).
    const weekFloorKey = lagosDayKeyOf(new Date(nowMs - 6 * DAY_MS));
    if (dayKey >= todayKey) return 'today';
    if (dayKey === yesterdayKey) return 'yesterday';
    if (dayKey >= weekFloorKey) return 'this_week';
    return 'earlier';
}

const BUCKET_ORDER: Array<{ key: 'today' | 'yesterday' | 'this_week' | 'earlier'; label: string }> = [
    { key: 'today', label: 'Today' },
    { key: 'yesterday', label: 'Yesterday' },
    { key: 'this_week', label: 'This week' },
    { key: 'earlier', label: 'Earlier' },
];

const newestFirst = (a: ConversationRowLike, b: ConversationRowLike) =>
    (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);

/**
 * Group conversation rows into renderable sections.
 *
 * @param rows      the user's conversation rows (any shape; missing Phase 1
 *                  fields degrade to a general thread).
 * @param nowMs     the current time — day buckets are computed from it so a
 *                  test can pin behaviour around a Lagos midnight.
 * @param opts      `query` filters by substring; `matterTitleById` supplies
 *                  live matter titles (a bound thread whose matter is absent
 *                  from the lookup renders "Matter unavailable").
 */
export function groupConversations(
    rows: readonly ConversationRowLike[],
    nowMs: number,
    opts: GroupConversationsOptions = {},
): ConversationSection[] {
    const query = String(opts.query || '').trim().toLowerCase();
    const liveTitles = opts.matterTitleById || {};

    const matches = (row: ConversationRowLike): boolean => {
        if (!query) return true;
        const hay = [row.title, row.matterTitle, row.preview]
            .map((v) => String(v || '').toLowerCase())
            .join('\n');
        return hay.includes(query);
    };

    // Archived rows never reach a section; the archived toggle owns them.
    const live = rows.filter((row) => !row.archivedAt && matches(row));

    const pinnedRows = live.filter((row) => row.pinned === true).sort(newestFirst);
    const rest = live.filter((row) => row.pinned !== true);

    // Matter sections, keyed by matterId, ordered by their newest thread.
    const byMatter = new Map<string, ConversationRowLike[]>();
    const generalRows: ConversationRowLike[] = [];
    for (const row of rest) {
        if (row.matterId) {
            const list = byMatter.get(row.matterId) || [];
            list.push(row);
            byMatter.set(row.matterId, list);
        } else {
            generalRows.push(row);
        }
    }

    const sections: ConversationSection[] = [];
    if (pinnedRows.length > 0) {
        sections.push({ id: 'pinned', kind: 'pinned', title: 'Pinned', rows: pinnedRows });
    }

    const matterSections: ConversationSection[] = [];
    for (const [matterId, list] of byMatter) {
        const sorted = [...list].sort(newestFirst);
        const liveTitle = String(liveTitles[matterId] || '').trim();
        const storedTitle = String(list[0]?.matterTitle || '').trim();
        // NEVER inject from a stored title when the live record is gone: the
        // header says so instead of impersonating the matter.
        const unavailable = !liveTitle;
        const header = liveTitle || (storedTitle ? `${storedTitle} (unavailable)` : 'Matter unavailable');
        matterSections.push({
            id: `matter:${matterId}`,
            kind: 'matter',
            title: header,
            rows: sorted,
            matterId,
            matterUnavailable: unavailable,
        });
    }
    matterSections.sort((a, b) => (Number(b.rows[0]?.updatedAt) || 0) - (Number(a.rows[0]?.updatedAt) || 0));
    sections.push(...matterSections);

    // General threads in Lagos day buckets.
    const buckets = new Map<string, ConversationRowLike[]>();
    for (const row of generalRows) {
        const bucket = dayBucketOf(row.updatedAt, nowMs);
        const list = buckets.get(bucket) || [];
        list.push(row);
        buckets.set(bucket, list);
    }
    for (const { key, label } of BUCKET_ORDER) {
        const list = buckets.get(key);
        if (list && list.length > 0) {
            sections.push({ id: `day:${key}`, kind: 'day', title: label, rows: [...list].sort(newestFirst) });
        }
    }

    return sections;
}
