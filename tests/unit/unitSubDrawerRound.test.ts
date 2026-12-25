/**
 * unitSubDrawerRound.test.ts — source contracts for the Unit Drawer
 * Uniformity, Payment Order & Header Switcher round (owner brief
 * 2026-12-19).
 *
 * §1 Unified sub-drawer surface — ONE canonical drawer-from-a-drawer
 *    behaviour (shared SubDrawer primitive): portal to body → edge-to-edge
 *    top-aligned panel, smooth slide-in, dimmed+blurred veil, click-outside
 *    dismissal, stacked Escape; Quick Payment and New Message both ride it;
 *    the LOCKED unit recipient state is untouched.
 * §2 Payment drawer ordering — Advance Payment sits DIRECTLY between
 *    Partial Payment and Source Record; the record-status actions stay at
 *    the top; Payment History stays interactive below them.
 * §3 Unit Detail header switcher — Prev/Next + quick dropdown in the unit
 *    drawer header, locked while the New Message draft is open.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

describe('§1 — unified sub-drawer surface, motion & backdrop', () => {
    const primitive = read('src/overlays/primitives/SubDrawer.tsx');

    it('the canonical SubDrawer portals to document.body (no trapped fixed panels)', () => {
        expect(primitive).toContain('createPortal(');
        expect(primitive).toContain('document.body');
    });

    it('edge-to-edge: the panel is top-aligned and bottom-anchored, never an inset box', () => {
        expect(primitive).toContain('absolute right-0 top-0 bottom-0');
        // No inline `fixed top-0` panel left in the Quick Payment tray — the
        // primitive's portalled panel is the only surface.
        const bars = read('src/components/details/ServiceChargeBars.tsx');
        expect(bars).not.toContain('fixed top-0 right-0 bottom-0');
    });

    it('smooth: the same top-aligned slide-in/ease as the New Message pull-out', () => {
        expect(primitive).toContain('animate-in slide-in-from-right duration-300');
    });

    it('reduced motion resolves the slide instantly (same discipline as .animate-fade-in)', () => {
        const css = read('src/index.css');
        expect(css).toContain('.sub-drawer-panel');
        expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.sub-drawer-panel\s*\{\s*animation: none;/);
    });

    it('focus blur & dismiss: dimmed + blurred veil, click-outside dismissal', () => {
        expect(primitive).toContain('bg-black/50 backdrop-blur-sm');
        expect(primitive).toContain('onClick={closeOnBackdropClick ? onClose : undefined}');
    });

    it('stacking: named rungs only — nestedDrawer (4700/4701) or drawer (4500/4501)', () => {
        expect(primitive).toContain('Z_CLASS.nestedDrawerVeil');
        expect(primitive).toContain('Z_CLASS.nestedDrawer');
        expect(primitive).toContain('Z_CLASS.drawerVeil');
        expect(primitive).toContain('Z_CLASS.drawer');
        expect(primitive).toContain("tier?: 'drawer' | 'nestedDrawer'");
    });

    it('behaviour contract (trap + scroll lock + stacked Escape) owned by the primitive', () => {
        expect(primitive).toContain('useOverlayBehavior({ isOpen: true, onClose, panelRef })');
    });

    it('Quick Payment rides the primitive with its tier passed through', () => {
        const bars = read('src/components/details/ServiceChargeBars.tsx');
        expect(bars).toContain('<SubDrawer onClose={onClose} tier={tier} label="Quick Payment">');
    });

    it('New Message drawer mode rides the same primitive — identical surface, motion and dismissal', () => {
        const compose = read('src/components/atrium/ComposeModal.tsx');
        expect(compose).toContain('<SubDrawer');
        expect(compose).toContain('tier="nestedDrawer"');
        expect(compose).toContain('closeOnBackdropClick={!loading}');
        // In-flight sends are protected from veil dismissal AND from Escape double-handling:
        // the composer's own escape registration is skipped in drawer mode (the primitive owns it).
        expect(compose).toContain('if (isDrawer) return;');
    });

    it('safety invariant: the LOCKED single-resident recipient state is untouched', () => {
        const compose = read('src/components/atrium/ComposeModal.tsx');
        expect(compose).toContain("To — this unit's resident");
        expect(compose).toContain('>Locked</span>');
        const pdv = read('src/components/details/PropertyDetailView.tsx');
        expect(pdv).toContain('tenancyStatus?.[String(unit.id)]');
        expect(pdv).toContain('lockedRecipient: {');
    });

    it('the centre presentation keeps its own portal shell (registry-style centre modal)', () => {
        const compose = read('src/components/atrium/ComposeModal.tsx');
        expect(compose).toContain("return createPortal(");
        expect(compose).toContain('onClick={loading ? undefined : onClose}');
    });
});

describe('§2 — Quick Payment / charge drawer ordering', () => {
    const bars = read('src/components/details/ServiceChargeBars.tsx');

    const idxOf = (needle: string, from = 0) => bars.indexOf(needle, from);

    it('Advance Payment sits DIRECTLY between Partial Payment and Source Record', () => {
        // Anchor on the unique JSX block comments — the tray body (later
        // prose in the file also mentions these phrases).
        const partial = bars.indexOf('{/* ── Partial Payment — banked amount');
        const advance = bars.indexOf('{/* ── Advance Payment — N cycles from this period');
        const source = bars.indexOf('{/* ── Source record (Phase 3, brief §9d)');
        expect(partial).toBeGreaterThan(-1);
        expect(partial).toBeLessThan(advance);
        expect(advance).toBeLessThan(source);
    });

    it('the record-status actions (PAID ON TIME / PAID LATE / RECORD OUTSTANDING) stay near the top', () => {
        const summary = idxOf('1. Status-first summary');
        const record = idxOf('Record Payment Status');
        const partial = bars.lastIndexOf('Partial Payment');
        expect(summary).toBeGreaterThan(-1);
        expect(record).toBeGreaterThan(summary);
        expect(record).toBeLessThan(partial);
        expect(idxOf("'Paid On Time'")).toBeGreaterThan(-1);
        expect(idxOf("'Paid Late'")).toBeGreaterThan(-1);
        expect(idxOf("'Record Outstanding'")).toBeGreaterThan(-1);
    });

    it('PAYMENT HISTORY stays interactive (click-to-switch periods) below the actions', () => {
        const record = idxOf('Record Payment Status');
        const history = idxOf('Payment History ·');
        const partial = bars.lastIndexOf('Partial Payment');
        expect(history).toBeGreaterThan(record);
        expect(history).toBeLessThan(partial);
        expect(bars).toContain('onPeriodSelect(p)');
    });

    it('receipt / idempotency guards untouched', () => {
        expect(bars).toContain('issueReceipt');
        expect(bars).toContain('DUPLICATE_RECEIPT');
        expect(bars).toContain('const { hasDemandRecord: _derived, ...storedRow } = updated;');
    });
});

describe('§3 — Unit Detail header unit switcher', () => {
    const cards = read('src/components/details/units/UnitsCardsView.tsx');

    it('the drawer header carries a compact Prev/Next + dropdown switcher', () => {
        expect(cards).toContain('aria-label="Previous unit"');
        expect(cards).toContain('aria-label="Next unit"');
        expect(cards).toContain('aria-label="Switch unit"');
        expect(cards).toContain('ChevronLeftIcon');
        expect(cards).toContain('ChevronRightIcon');
    });

    it('stepping wraps across the unit list without leaving the drawer', () => {
        expect(cards).toContain('entries[(switcherIdx + delta + entries.length) % entries.length]');
        expect(cards).toContain('onOpen(next)');
    });

    it('LOCKED while the New Message draft is open — controls disabled with an explanation', () => {
        expect(cards).toContain('const switchLocked = composeDrawerOpen;');
        expect(cards).toContain('Unit switching is locked while the message draft is open');
        expect(cards).toContain('switchLockHint');
        expect(cards).toMatch(/disabled=\{!switcherReady \|\| switchLocked\}/);
        expect(cards).toContain("composeDrawerOpen = false");
    });

    it('switching a unit remounts the detail band — no stale Quick Payment state across units', () => {
        expect(cards).toContain('key={String(drawerEntry.unit.id)}');
        expect(cards).toContain('drawerPanelRef.current.scrollTop = 0');
    });

    it('the lock is wired from the composer state (PropertyDetailView → UnitsConsole → UnitsCardsView)', () => {
        const uc = read('src/components/details/units/UnitsConsole.tsx');
        const pdv = read('src/components/details/PropertyDetailView.tsx');
        expect(uc).toContain('composeDrawerOpen={composeDrawerOpen}');
        expect(pdv).toContain("composeDrawerOpen={!!composePrefill && composePresentation === 'drawer'}");
    });
});
