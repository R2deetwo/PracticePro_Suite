/**
 * atriumBriefPartA.test.ts — Part A of the Atrium/Komplete Properties, Units
 * & Estate Operations brief (docs/audits/ATRIUM_KOMPLETE_Properties_Units_
 * Discovery_and_Implementation_Plan.md, Phase 1):
 *
 *   §2 the four Overview KPI cards share ONE theme-token surface
 *   §3 the Calendar uses the dashboard card-premium convention
 *   §4 the New Property form cannot trap scroll on mobile
 *
 * Testing style: source-contract tests (the R16/R77/phase1InteractionTruth
 * pattern) — these pin the exact styling/behaviour contract the brief's
 * acceptance criteria require. Theme coverage across the 12 supported
 * themes is verified BY CONSTRUCTION: the fix replaces hardcoded rgba
 * literals (.glass-card) with the var-backed card-premium surface whose
 * white/zinc/slate variables every html.theme-* block remaps.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolvePath(here, '../../convex/myFunctions.ts'))
    ? resolvePath(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf-8');

describe('Brief §2 — the four KPI cards share one theme-token surface', () => {
    const statCard = read('src/components/StatCard.tsx');
    const statsWidget = read('src/components/dashboard/StatsWidget.tsx');

    it('StatCard renders on card-premium (var-backed, theme-following), not glass-card (hardcoded rgba)', () => {
        expect(statCard).toContain('relative card-premium p-4 h-28');
        expect(statCard).not.toContain('glass-card');
        expect(statCard).not.toContain('rounded-lg h-28');
    });

    it('the money card keeps the premium surface + its own halo accent (preserved identity)', () => {
        expect(statsWidget).toContain('relative card-premium p-4 halo-hover h-28');
    });

    it('every StatCard slot keeps the rounded-2xl wrapper (uniform radius across the row)', () => {
        const slots = statsWidget.split('h-28 relative rounded-2xl isolate transform-gpu').length - 1;
        expect(slots).toBe(3);
    });

    it('no gray-* tokens anywhere in the KPI files (P4 zero-tolerance)', () => {
        for (const src of [statCard, statsWidget]) {
            expect(src).not.toMatch(/\bgray-\d{2,3}\b/);
        }
    });

    it('no new raw form elements in the KPI files (ADR-0004 ratchet stays flat)', () => {
        expect((statsWidget.match(/<button/g) || []).length).toBe(2); // INV/RENT toggle only
        expect((statCard.match(/<button/g) || []).length).toBe(1);    // sensitivity eye only
    });
});

describe('Brief §3 — the Calendar uses the dashboard card convention', () => {
    const mini = read('src/components/MiniCalendar.tsx');

    it('the outer container is card-premium (same convention as Firm Tasks / Recent Matters), not glass-premium', () => {
        expect(mini).toContain('className="card-premium p-4 flex flex-col h-full halo-hover rounded-2xl overflow-hidden"');
        expect(mini).not.toContain('glass-premium');
    });

    it('calendar interactions are untouched (header, nav, day view all still present)', () => {
        expect(mini).toContain("setView('month')");
        expect(mini).toContain('border-b border-slate-100 dark:border-zinc-700/50');
    });

    it('event dots derive from EVENTS with a resolved representative colour — never grey for a real event', () => {
        // CALENDAR COLOUR FIX (2026-12-21): the dot layer derives each event's
        // colour through resolveEventColorClass(event.type, eventTypes) —
        // exact type match, normalised/fuzzy alias match, then a stable
        // palette colour. Seeded firm types store HEX colours (#ef4444 …) and
        // legacy Vox/AI writes carry raw purposes ('Hearing' vs 'Court
        // Hearing'), which the old getEventTypeColorClass(et?.color || 'gray')
        // lookup collapsed to the grey dim-500 token: every dot was grey.
        // One dot PER EVENT (overlapping) so a multi-event day shows each
        // event's own colour.
        expect(mini).toContain('resolveEventColorClass(event.type, eventTypes)');
        expect(mini).toContain('?.dots || []');
        expect(mini).toContain('dayDots.slice(0, 4)');
        expect(mini).not.toContain('dayEventTypes');
        // the old gate pushed into `types` ONLY on a match — the absence of a
        // types-shaped map is the fix's contract
        expect(mini).not.toContain('types: CustomEventType[]');
    });
});

describe('Brief §4 — the New Property form cannot trap scroll on mobile', () => {
    const form = read('src/components/forms/PropertyForm.tsx');
    const accordion = form.slice(
        form.indexOf('const AccordionSectionInner'),
        form.indexOf('const AccordionSection = React.memo'),
    );

    it('accordion expansion fires NO programmatic scroll (the iOS gesture-claim trap)', () => {
        expect(accordion).toContain('onToggle(id);');
        expect(accordion).not.toContain('scrollIntoView');
        expect(accordion).not.toContain('headerRef');
    });

    it('expanded accordion content grows naturally — conditional render, no max-height clamp', () => {
        expect(accordion).toContain('{isOpen && (');
        expect(accordion).not.toMatch(/\bmax-h-/);
    });

    it('the rental auto-reveal stands down once the user has interacted', () => {
        expect(form).toContain('const userInteractedRef = useRef(false);');
        // the effect-level guard + both the rAF call and the 300ms re-fire
        const guards = form.split('if (userInteractedRef.current) return;').length - 1;
        expect(guards).toBeGreaterThanOrEqual(3);
        expect(form).toContain('onTouchStart={() => { userInteractedRef.current = true; }}');
        expect(form).toContain('onWheel={() => { userInteractedRef.current = true; }}');
    });

    it('the sticky footer matches the body padding — no horizontal overflow in the scroll container', () => {
        expect(form).toContain('sticky -bottom-4 sm:-bottom-5 -mx-3 sm:-mx-6 px-3 sm:px-6');
    });
});

describe('Brief §4 — ModalShell keyboard-cap self-heal', () => {
    const shell = read('src/overlays/primitives/ModalShell.tsx');

    it('focusout triggers a keyboard-height recompute (stale-cap recovery)', () => {
        expect(shell).toContain("window.addEventListener('focusout', handleFocusOut)");
        expect(shell).toContain('setTimeout(update, 350)');
    });

    it('the existing keyboard cap and the field re-centering polish remain untouched', () => {
        expect(shell).toContain('maxHeight: `calc(100% - ${keyboardHeight}px)`');
        expect(shell).toContain('scrollFocusedIntoView');
        expect(shell).toContain('px-3 py-3 sm:px-6 sm:py-5'); // the body padding the footer now matches
    });
});
