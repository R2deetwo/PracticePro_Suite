/**
 * Phase 3 — interaction polish round (form anatomy, dock unification, D12
 * remnant, D18 wire-or-delete, AloaPanel scroll-lock decision, next-tier
 * drawer standards).
 *
 * Two layers of pins, same as the interaction-audit suite:
 *  - REAL unit tests for the new pure modules (closeGuard stack discipline,
 *    recordIdentity resolution + defensiveness).
 *  - Source contracts for the surface changes (ModalShell capabilities,
 *    guard wiring in the two big forms, TrustDeleteReasonModal portal +
 *    required-reason dismissal, BillingMonitor tier, D18 state).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

import { registerCloseGuard, runCloseGuard, closeGuardDepth, resetCloseGuards } from '../../src/overlays/primitives/closeGuard';
import { computeRecordSubtitle } from '../../src/overlays/recordIdentity';

// ─── closeGuard: stack discipline ────────────────────────────────────────────

describe('closeGuard — shared unsaved-change registry', () => {
    beforeEach(() => {
        // Drain anything left by asymmetric tests (there should be none).
        // IDENTITY-BASED UNREGISTRATION (overlay round 2026-12-26):
        // registerCloseGuard(null) is now a no-op — the depth decrements
        // only through the returned unregister function, so the old
        // pop-until-empty drain loop would spin forever.
        resetCloseGuards();
    });

    it('approves the close when no guard is registered', () => {
        expect(runCloseGuard()).toBe(true);
    });

    it('routes through the topmost guard only', () => {
        const calls: string[] = [];
        const unregisterDock = registerCloseGuard(() => { calls.push('dock'); return true; });
        const unregisterRegistry = registerCloseGuard(() => { calls.push('registry'); return false; });

        expect(runCloseGuard()).toBe(false);
        expect(calls).toEqual(['registry']); // the dock guard never ran

        unregisterRegistry(); // registry modal closes → identity-based removal
        expect(runCloseGuard()).toBe(true); // dock guard runs now
        expect(calls).toEqual(['registry', 'dock']);
        unregisterDock();
    });

    it('a vetoing guard is expected to own the real close (contract doc)', () => {
        // The shell never closes when the guard returns false — the guard's
        // own confirmation flow performs onClose. Pin the veto semantics.
        const unregister = registerCloseGuard(() => false);
        expect(runCloseGuard()).toBe(false);
        unregister(); // identity-based cleanup (registerCloseGuard(null) is a no-op now)
    });
});

// ─── recordIdentity: the header's record-identity line ──────────────────────

describe('recordIdentity — context subtitle resolution', () => {
    const lists = {
        matters: [{ id: 'm1', title: 'Smith v. ACME Ltd', suitNumber: 'LD/1234/25', clientId: 'c1' }],
        properties: [{ id: 'p1', name: '20 Westsyde Drive', ownershipType: 'managed', contactId: 'c1' }],
        contacts: [{ id: 'c1', name: 'Chukwudi Obi', category: 'Client' }, { id: 'c2', name: 'Ada Nwosu', category: 'Landlord' }],
        tasks: [{ id: 't1', title: 'File defence', matterId: 'm1', dueDate: '2026-02-01' }],
        events: [{ id: 'e1', title: 'Case conference', date: '2026-03-10T09:00:00Z', court: 'Ikeja High Court' }],
        documents: [{ id: 'd1', title: 'Originating process', matter: { id: 'm1', title: 'Smith v. ACME Ltd' } }],
        invoices: [{ id: 'i1', invoiceNumber: 'INV-0042', client: { id: 'c1', name: 'Chukwudi Obi' } }],
    };

    it('resolves the matter identity: title · suit · client', () => {
        expect(computeRecordSubtitle('editMatter', 'm1', lists)).toBe('Smith v. ACME Ltd · Suit No: LD/1234/25 · Client: Chukwudi Obi');
    });

    it('resolves the property identity with the owner', () => {
        expect(computeRecordSubtitle('editProperty', 'p1', lists)).toBe('20 Westsyde Drive · Managed · Owner: Chukwudi Obi');
    });

    it('newProperty speaks the OWNER (editingId carries the contact id on that path)', () => {
        expect(computeRecordSubtitle('newProperty', 'c2', lists)).toBe('Ada Nwosu · Landlord');
    });

    it('resolves task with its matter and a readable due date', () => {
        const s = computeRecordSubtitle('editTask', 't1', lists)!;
        expect(s).toContain('File defence');
        expect(s).toContain('Matter: Smith v. ACME Ltd');
        expect(s).toMatch(/Due 1 Feb 2026/);
    });

    it('resolves invoice and document identities', () => {
        expect(computeRecordSubtitle('editInvoice', 'i1', lists)).toBe('INV-0042 · Chukwudi Obi');
        expect(computeRecordSubtitle('editDocument', 'd1', lists)).toBe('Originating process · Matter: Smith v. ACME Ltd');
    });

    it('returns undefined for new records without an id, unknown types, and missing records', () => {
        expect(computeRecordSubtitle('editMatter', undefined, lists)).toBeUndefined();
        expect(computeRecordSubtitle('editMatter', null, lists)).toBeUndefined();
        expect(computeRecordSubtitle('someOtherModal', 'm1', lists)).toBeUndefined();
        expect(computeRecordSubtitle('editMatter', 'does-not-exist', lists)).toBeUndefined();
    });

    it('never throws on malformed rows (defensive by contract)', () => {
        const broken = { matters: [{ id: 'm1' }], contacts: [null, 42], properties: [{ id: 'p1', address: '   ' }] };
        expect(() => computeRecordSubtitle('editMatter', 'm1', broken)).not.toThrow();
        expect(computeRecordSubtitle('editProperty', 'p1', broken)).toBeUndefined(); // blank address → no line
        expect(() => computeRecordSubtitle('editTask', 'x', { tasks: [null] })).not.toThrow();
    });
});

// ─── Source contracts ────────────────────────────────────────────────────────

describe('Phase 3 source contracts', () => {
    const shell = read('src/overlays/primitives/ModalShell.tsx');

    it('ModalShell: guarded dismissal path covers Escape, backdrop and header close', () => {
        expect(shell).toContain('confirmClose?: () => boolean');
        expect(shell).toContain('const requestClose = useCallback');
        expect(shell).toContain('return pushEscapeHandler(requestClose);');
        expect(shell).toContain('onClick={requestClose}'); // backdrop
        expect(shell).toMatch(/onClick=\{requestClose\}[\s\S]{0,500}aria-label="Close modal"/); // header close
    });

    it('ModalShell: zTier override and subtitle exist; default tier unchanged', () => {
        expect(shell).toContain('zTier?: number');
        expect(shell).toContain('zIndex: zTier ?? Z_TIERS.modal');
        expect(shell).toContain('subtitle?: React.ReactNode');
        expect(shell).toContain('{subtitle && (');
    });

    it('ModalShell: right/left surfaces REPLACE via cardClass (no max-w-md fight)', () => {
        expect(shell).toContain("dockedSurface.replace('max-w-md', '')");
    });

    it('ModalLayer passes the subtitle and the shared guard to every registry modal', () => {
        const layer = read('src/overlays/layers/ModalLayer.tsx');
        expect(layer).toContain('computeRecordSubtitle');
        expect(layer).toContain('confirmClose: runCloseGuard');
        expect(layer).toContain('subtitle: resolvedSubtitle');
    });

    it('the two big forms register the unsaved guard (both hosting paths covered)', () => {
        const matter = read('src/components/forms/MatterForm.tsx');
        expect(matter).toContain('useUnsavedFormGuard({ onClose, isSubmitting })');
        expect(matter).toContain('onChange={markDirty}');
        expect(matter).toContain('if (guardedClose()) onClose()');
        expect(matter).toContain('{unsavedConfirmDialog}');

        const property = read('src/components/forms/PropertyForm.tsx');
        expect(property).toContain('dirtyRef: formTouched');
        expect(property).toContain('confirm }'); // reuses its own confirm instance
        expect(property).toContain('if (guardedClose()) onClose()');
    });

    it('the guard hook vetoes in-flight submits without a prompt', () => {
        const hook = read('src/overlays/primitives/useUnsavedFormGuard.ts');
        expect(hook).toContain('if (submittingRef.current) return false');
        expect(hook).toContain('registerCloseGuard(guardedClose)');
    });

    it('TrustDeleteReasonModal: portal + contract, and backdrop can no longer dismiss a required-reason flow', () => {
        const src = read('src/components/details/TrustAccountTab.tsx');
        expect(src).toContain('useOverlayBehavior');
        expect(src).toMatch(/createPortal\(/);
        expect(src).not.toContain("onClick={busy ? undefined : onClose}"); // backdrop-dismiss gone
        expect(src).toContain('finally {\n                                setBusy(false);');
    });

    it('BillingMonitor outbox drawer: modalStack rung + behaviour contract (D12 remnant)', () => {
        const src = read('src/components/BillingMonitorView.tsx');
        expect(src).toContain('Z_CLASS.modalStack');
        expect(src).not.toContain('Z_CLASS.toastSub} flex');
        expect(src).toContain('useOverlayBehavior');
    });

    it('AloaPanel: scroll lock adopted; trap stays local; Escape moved to the SHARED STACK (interaction round 2026-12-26 — topmost-first beats the bespoke window listener)', () => {
        const src = read('src/components/aloa/AloaPanel.tsx');
        expect(src).toContain('useOverlayBehavior({');
        expect(src).toContain('trapFocus: false'); // §1.4 owns trapping
        expect(src).toContain('closeOnEscape: true'); // via the escape stack
        expect(src).not.toContain("window.addEventListener('keydown', onKey)");
    });

    it('D18 superseded (2026-12-26 live-activity consolidation): the banner FLOAT is retired — the Activity Island renders connectivity banners, the queue APIs stay', () => {
        const app = read('src/components/App.tsx');
        expect(app).not.toContain('<BannerLayer');
        // addBanner/dismissBanner remain available for genuinely blocking surfaces
        const ui = read('src/contexts/UIContext.tsx');
        expect(ui).toContain('const addBanner = React.useCallback');
        expect(ui).toContain('const dismissBanner = React.useCallback');
        // the island is the one floating surface, always mounted
        expect(app).toContain('<ActivityIsland />');
    });

    it('D18 deleted: no dead OverlayProvider, no dead presentation docked path', () => {
        const registry = read('src/overlays/registry/modalRegistry.tsx');
        expect(registry).toContain("export type ModalPresentation = 'center' | 'fullscreen';");
        expect(registry).not.toContain("| 'docked'");
        // OverlayProvider.tsx must no longer exist — read() throws if missing.
        expect(() => read('src/overlays/OverlayProvider.tsx')).toThrow();
    });
});
