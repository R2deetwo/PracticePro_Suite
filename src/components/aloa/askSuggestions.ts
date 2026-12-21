/**
 * Ask — context-aware empty-state suggestions.
 *
 * The old landing screen hard-coded four prompt chips per product. This pure
 * builder turns the user's ACTUAL workspace (an injected entity, upcoming
 * hearings, open matters, tasks due soon) into a small ordered set of useful,
 * actionable suggestions. It is deliberately pure (no React, no hooks) so it
 * is unit-testable and can be reused by any Ask surface.
 */

export interface AloaSuggestion {
    /** Stable key for React lists. */
    key: string;
    /** Short kicker shown above the line (Hearings · Matters · Tasks …). */
    kicker: string;
    /** The compact headline shown in the card. */
    label: string;
    /** The text placed in the composer when tapped (never auto-sent). */
    prompt: string;
}

export interface AloaSuggestionInput {
    isAtrium?: boolean;
    matters?: ReadonlyArray<{ id?: string; title?: string; status?: string }> | null;
    events?: ReadonlyArray<{ id?: string; title?: string; date?: string; type?: string }> | null;
    tasks?: ReadonlyArray<{ id?: string; title?: string; dueDate?: string | null; status?: string }> | null;
    injectedContext?: { entityType?: string; entityName?: string } | null;
    dataLoaded?: boolean;
    now?: Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const withinDays = (iso: string | undefined | null, days: number, now: Date): boolean => {
    if (!iso) return false;
    const t = new Date(iso).getTime();
    if (!Number.isFinite(t)) return false;
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    return t >= start - DAY_MS && t <= start + days * DAY_MS;
};

const titleOf = (value: string | undefined, fallback: string) => (value && value.trim() ? value.trim() : fallback);

/** Ordered, de-duplicated, capped at four. The first suggestion always
 *  reflects the strongest available context; a drafting action is guaranteed
 *  somewhere in the set so the screen is useful even with no records. */
export const buildAloaSuggestions = (input: AloaSuggestionInput): AloaSuggestion[] => {
    const now = input.now || new Date();
    const isAtrium = !!input.isAtrium;
    const out: AloaSuggestion[] = [];
    const seen = new Set<string>();
    const push = (s: AloaSuggestion) => {
        if (out.length >= 4 || seen.has(s.key)) return;
        seen.add(s.key);
        out.push(s);
    };

    // 1. Entity-scoped Ask (opened from a matter/property/contact screen).
    const entityName = input.injectedContext?.entityName?.trim();
    if (entityName) {
        push({
            key: 'entity',
            kicker: input.injectedContext?.entityType === 'property' ? 'Property' : 'Matter',
            label: `Summarise ${titleOf(entityName, 'this record')}`,
            prompt: `Summarise the latest developments on ${entityName} and what needs my attention.`,
        });
    }

    // 2. Upcoming hearings / diary dates (legal) or lease events (Atrium).
    const upcoming = (input.events || []).filter(e => withinDays(e.date, 14, now) && (e.title || '').trim());
    if (upcoming.length > 0) {
        const first = titleOf(upcoming[0].title, 'your next hearing').replace(/^[⚡]\s*/, '');
        push({
            key: 'hearings',
            kicker: isAtrium ? 'Diary' : 'Hearings',
            label: `${upcoming.length} upcoming date${upcoming.length === 1 ? '' : 's'} — incl. ${first}`,
            prompt: isAtrium
                ? 'Show my upcoming diary dates for the next two weeks and what needs preparation.'
                : 'Show my upcoming hearings for the next two weeks and what needs preparation.',
        });
    }

    // 3. Open matters / portfolio.
    const openMatters = (input.matters || []).filter(m => m.id && (m.status || '').toLowerCase() !== 'closed' && (m.status || '').toLowerCase() !== 'archived');
    if (openMatters.length > 0) {
        const first = titleOf(openMatters[0].title, 'my matters');
        push({
            key: 'matters',
            kicker: isAtrium ? 'Portfolio' : 'Matters',
            label: `${openMatters.length} open ${isAtrium ? 'properties' : 'matters'} — incl. ${first}`,
            prompt: isAtrium
                ? 'Summarise my portfolio and flag the properties that need attention.'
                : `Summarise ${first} and flag what needs attention.`,
        });
    }

    // 4. Tasks due within 7 days.
    const dueSoon = (input.tasks || []).filter(t => withinDays(t.dueDate, 7, now) && (t.status || '').toLowerCase() !== 'done' && (t.status || '').toLowerCase() !== 'completed');
    if (dueSoon.length > 0) {
        push({
            key: 'tasks',
            kicker: 'Tasks',
            label: `${dueSoon.length} task${dueSoon.length === 1 ? '' : 's'} due this week`,
            prompt: 'What tasks are due in the next seven days, and which need me first?',
        });
    }

    // 5. Guaranteed drafting action (also the honest fallback when data is
    //    still loading or the workspace is empty).
    push({
        key: 'drafting',
        kicker: 'Drafting',
        label: isAtrium ? 'Draft a tenancy notice' : 'Draft a Motion on Notice',
        prompt: isAtrium
            ? 'Draft a tenancy notice using this matter\'s information.'
            : 'Draft a Motion on Notice using the information in my matter.',
    });

    return out;
};

/** Honest loading/fallback copy — the screen never depends on a successful
 *  data load. */
export const aloaEmptyStateNotice = (input: AloaSuggestionInput): string | null => {
    if (input.dataLoaded === false) {
        return 'Loading your workspace — suggestions will sharpen as records arrive.';
    }
    if (!input.injectedContext && (input.matters?.length || 0) === 0 && (input.events?.length || 0) === 0) {
        return 'No workspace records yet — start by drafting, or ask about Nigerian law.';
    }
    return null;
};
