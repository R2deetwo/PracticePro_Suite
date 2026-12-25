/**
 * settingsSearch — pure nav quick-search for the Settings sidebar
 * (2026-11-25, Antigravity audit response: "Navigation Overload — over 18
 * settings sections in a single nested list, making it hard to locate
 * specific preferences").
 *
 * PURE module — no React imports — so the filter grammar is unit-testable
 * and reusable by any nav (settings, admin, drawer variants).
 *
 * Match rules (deliberate, deterministic):
 *   - empty / whitespace-only query → the groups pass through untouched;
 *   - a GROUP-level hit (label, description or keywords) keeps the group
 *     AND all of its children (the user searched for the group, not one
 *     panel);
 *   - a CHILD-only hit (label or keywords) prunes the group to the
 *     matching children (the user searched for a specific panel);
 *   - matching is case-insensitive substring on trimmed input;
 *   - no hits → empty array (the caller renders the "no match" note).
 *
 * KEYWORDS (Settings Overhaul Pass 2): labels alone made the nav search
 * feel unreliable — "password" never found Security, "theme" never found
 * Display, "invoice" never found Billing. Groups and children may now
 * declare `keywords: string[]` synonyms (plain words users actually type);
 * they are matched with the same case-insensitive substring grammar. The
 * field is optional so existing callers and tests are unchanged.
 */

export interface SearchableChild {
  label: string;
  /** Optional search synonyms — words users type that aren't in the label. */
  keywords?: string[];
}

export interface SearchableGroup<C extends SearchableChild> {
  label: string;
  description?: string;
  /** Optional search synonyms for the group itself. */
  keywords?: string[];
  children: C[];
}

export function filterSettingsGroups<
  C extends SearchableChild,
  G extends SearchableGroup<C>,
>(groups: G[], rawQuery: string): G[] {
  const query = rawQuery.trim().toLowerCase();

  if (!query) return groups;

  const out: G[] = [];
  for (const group of groups) {
    const groupLabel = group.label.toLowerCase();
    const groupDescription = (group.description ?? "").toLowerCase();
    const groupKeywords = (group.keywords ?? []).map((k) => k.toLowerCase());
    if (
      groupLabel.includes(query) ||
      groupDescription.includes(query) ||
      groupKeywords.some((k) => k.includes(query) || query.includes(k))
    ) {
      // Group-level hit: keep the group with ALL of its children.
      out.push(group);
      continue;
    }
    const childHits = group.children.filter(
      (child) =>
        child.label.toLowerCase().includes(query) ||
        (child.keywords ?? []).some(
          (k) => k.toLowerCase().includes(query) || query.includes(k.toLowerCase()),
        ),
    );
    if (childHits.length > 0) {
      // Child-only hit: prune to the matching children.
      out.push({ ...group, children: childHits } as G);
    }
  }
  return out;
}

/** True when the query is active and produced zero groups (empty state). */
export function isSettingsSearchActive(query: string): boolean {
  return query.trim().length > 0;
}
