/**
 * cardsUnitsPolish suite — the 2026-12-15 owner brief:
 *
 *   CHUNK 4 — hover-reveal row actions on Matters & Properties cards, and
 *             the EXPIRED pill becomes an interactive jump to expired units.
 *   CHUNK 5 — the property Units tab header is decluttered (no filter-pill
 *             row, no stray help button; secondary filters in a ⋮ overflow),
 *             the `/` search shortcut focuses+selects without any "jump to
 *             no units", and search covers status/lease terms.
 *
 *   STITCH ROUND (2026-12-26) — the owner's Google Stitch restyle brings the
 *             filter pills BACK as a dedicated live-count strip
 *             (the shared UnifiedFilterToolbar chip row) between Group and
 *             + Add Unit;
 *             the 2026-12-15 bans still hold (the strip carries its own
 *             accessible name and the ⋮ overflow stays the full menu).
 *
 * Source-pin style (readFileSync + substring/regex) — the house convention
 * for interaction contracts that need a DOM or an app boot to exercise.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

// The one reveal grammar every hidden-at-rest action must carry: hover
// reveal + keyboard focus reveal + the touch escape hatch (the
// TOUCH-VISIBILITY lesson: touch WebViews have no hover, so
// `[@media(hover:none)]` keeps the actions visible there).
const REVEAL = "opacity-0 group-hover:opacity-100 focus:opacity-100";
const TOUCH_HATCH = "[@media(hover:none)]:opacity-100";

describe("CHUNK 4 — hover-reveal actions on Matters cards", () => {
  it("close/reopen + delete hide at rest and reveal on hover/focus (touch hatch included)", () => {
    const src = read("src/components/MatterList.tsx");
    expect(src).toContain(REVEAL);
    expect(src).toContain(TOUCH_HATCH);
    // THREE action controls carry the reveal (reopen button, close button,
    // delete button) — count the reveal occurrences.
    const reveals = src.split(REVEAL).length - 1;
    expect(reveals, `expected >=3 reveal fragments, found ${reveals}`).toBeGreaterThanOrEqual(3);
  });

  it("the active-reminder badge never hides — only the setter bell does", () => {
    const src = read("src/components/InlineMatterReview.tsx");
    // The bell button (the inactive-state setter) carries the reveal…
    expect(src).toContain(REVEAL);
    expect(src).toContain(TOUCH_HATCH);
    // …and the ACTIVE-reminder badge branch (status, not an action) must not
    // carry opacity-0 anywhere in its block: the badge renders before the
    // bell return, so assert the badge branch has no reveal class.
    const badgeBranch = src.split("if (reminder && !reminder.dismissed)")[1]!.split("const menu =")[0]!;
    expect(badgeBranch).not.toContain("opacity-0");
  });
});

describe("CHUNK 4 — Properties card + interactive EXPIRED pill", () => {
  it("the delete action hides at rest and reveals on hover/focus (touch hatch included)", () => {
    const src = read("src/components/PropertyManagerView.tsx");
    expect(src).toContain(REVEAL);
    expect(src).toContain(TOUCH_HATCH);
  });

  it("the EXPIRED chip is a ui/Button that jumps to expired units (never the card's own navigation)", () => {
    const src = read("src/components/PropertyManagerView.tsx");
    // Interactive chip: bare ui/Button (ratchet-safe) + stopPropagation + the
    // deep-link callback — the card itself navigates to Summary, so the pill
    // must not double-navigate.
    expect(src).toContain('className="prop-expired-chip prop-expired-chip--interactive"');
    expect(src).toMatch(/onClick=\{\(e\) => \{ e\.stopPropagation\(\); onJumpToExpired\?\.\(\); \}\}/);
    // Plumb: the card loop binds it per property.
    expect(src).toContain("onJumpToExpired={() => onJumpToExpiredUnits(item.property.id)}");
  });

  it("App.tsx wires the pill to the Units tab with the expired filter + overdue highlight", () => {
    const src = read("src/components/App.tsx");
    expect(src).toContain(
      "onJumpToExpiredUnits={(id: string) => navigateTo('propertyDetail', id, { tab: 'units', reason: 'lease_expired', highlight: 'overdue', unitsFilter: 'expired' })}",
    );
  });

  it("the chip reads as tappable (cursor + focus ring) in both modes", () => {
    const css = read("src/index.css");
    expect(css).toContain(".prop-expired-chip--interactive");
    expect(css).toMatch(/\.prop-expired-chip--interactive\s*\{\s*cursor: pointer;/);
    expect(css).toContain(".prop-expired-chip--interactive:focus-visible");
  });

  it("PropertyDetailView forwards unitsFilter from the deep-link context", () => {
    const src = read("src/components/details/PropertyDetailView.tsx");
    expect(src).toContain("if (ctx?.unitsFilter) {");
    expect(src).toContain("deepLinkFilter={deepLinkUnitsFilter}");
  });
});

describe("CHUNK 5 — Units tab declutter + search", () => {
  it("the resting toolbar carries the four Stitch chips inline (All · Action · Arrears · Expiring) with live counts — no stray help button", () => {
    // MASTER-DETAIL STANDARDISATION (supersedes the 2026-12-15 declutter): the
    // owner's Stitch design puts the four primary attention filters BACK in
    // the one-row toolbar, every count live from the same `counts` record the
    // rows filter with. Secondary filters stay in the ⋮ overflow. Help lives
    // in that menu (the existing Keyboard Shortcuts modal), not as a button.
    const toolbar = read("src/components/details/units/UnitsToolbar.tsx");
    expect(toolbar).toContain("UnifiedFilterToolbar");
    expect(toolbar).not.toContain("FILTER_CHIPS");
    expect(toolbar).toContain("{ key: 'all', label: 'All', count: counts.all, selected: nothingActive }");
    expect(toolbar).toContain("{ key: 'action', label: 'Action', tone: 'danger' }");
    expect(toolbar).toContain("{ key: 'arrears', label: 'Arrears' }");
    expect(toolbar).toContain("{ key: 'expiring', label: 'Expiring', tone: 'warning' }");
    expect(toolbar).toContain("count: counts[chip.key]");
    expect(toolbar).not.toContain("HelpCircle"); // the stray help button is gone
    expect(toolbar).toContain("onOpenHelp"); // help opens the existing shortcuts modal from the ⋮ menu
  });

  it("the toolbar keeps + Add Unit prominent and every SECONDARY filter in the ⋮ overflow", () => {
    const toolbar = read("src/components/details/units/UnitsToolbar.tsx");
    expect(toolbar).toContain('icon={Plus}');
    expect(toolbar).toContain("Add Unit");
    expect(toolbar).toContain("icon={MoreHorizontal}"); // the ⋮ trigger
    expect(toolbar).toContain("MenuLabel"); // "Filter units"
    expect(toolbar).toContain("'expired'"); // the Expired-leases filter row
    expect(toolbar).toContain("Clear all filters");
    // The active-filter count badge keeps the state discoverable.
    expect(toolbar).toContain("{filterCount > 0 && (");
    // The legacy Cards presentation and the keyboard help live here too —
    // never in the resting row.
    expect(toolbar).toContain("Cards view");
    expect(toolbar).toContain("Table view");
    expect(toolbar).toContain("Keyboard shortcuts");
  });

  it("the console supports the expired filter (deep link + ⋮ row share one rubric)", () => {
    const src = read("src/components/details/units/UnitsConsole.tsx");
    // 2026-12-27 (Atrium remediation §6): the filter rubric moved into the
    // shared unitMatchesFilters predicate (one rule for rendering AND the
    // post-create visibility check) — the expired rule lives there now.
    expect(read("src/components/details/units/useUnitHealth.ts")).toContain("if (f === 'expired') return entry.health.daysOverstayed > 0;");
    // PHASE 2 (2026-12-18, brief §8) ratchet: the attention categories joined
    // the valid filter set — the base list is unchanged, the severity-ordered
    // queue categories spread after it (queue chips drive the same machinery).
    expect(src).toContain("const VALID_FILTERS: UnitFilter[] = ['occupied', 'vacant', 'maintenance', 'listed', 'expired', 'action', 'watch', ...ATTENTION_SEVERITY_ORDER];");
    // The deep-link effect replaces filters/search for a focused arrival.
    expect(src).toContain("setActiveFilters(prev => (prev.length === 1 && prev[0] === f ? prev : [f]));");
    expect(src).toContain("setSearch('');");
  });

  it("the more-below cue points downward while more expired units exist further down", () => {
    const src = read("src/components/details/units/UnitsConsole.tsx");
    expect(src).toContain('data-testid="units-expired-cue"');
    expect(src).toContain("{expiredBelowCount} more expired below");
    expect(src).toContain("advanceExpiredCue");
    // Advance scrolls to the row the same way the deep link does.
    expect(src).toContain('document.querySelector(`[data-unit-id="${next.unit.id}"]`)');
  });

  it("a zero-result search stays INLINE — the console never 'jumps to no units'", () => {
    const src = read("src/components/details/units/UnitsConsole.tsx");
    expect(src).toContain('data-testid="units-no-match"');
    expect(src).toContain("the console stays put");
    // The old big EmptyState card for zero matches is retired.
    expect(src).not.toContain(`title="No units match"`);
    expect(src).not.toMatch(/description="Try clearing the filters or searching for something else."/);
    expect(src).toContain("Clear search");
    expect(src).toContain("Clear filters");
  });

  it("`/` focuses AND selects the search input; typing guard stays", () => {
    const src = read("src/components/details/units/UnitsConsole.tsx");
    expect(src).toContain("searchInputRef.current?.focus();");
    expect(src).toContain("searchInputRef.current?.select?.();");
    expect(src).toContain("target.isContentEditable");
    expect(src).toContain("const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'");
  });

  it("search covers unit, tenant, status, lease dates and the derived expired state", () => {
    // 2026-12-27 (§6): search fields live in the shared unitMatchesFilters
    // predicate — same vocabulary (unit/tenant/status/lease dates/expired).
    const health = read("src/components/details/units/useUnitHealth.ts");
    expect(health).toContain("const leaseTxt =");
    expect(health).toContain("entry.health.daysOverstayed > 0 ? 'expired' : ''");
    expect(health).toContain("${String(entry.unit.status || '')} ${leaseTxt}");
  });

});
