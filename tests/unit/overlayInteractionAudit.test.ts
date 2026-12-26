/**
 * overlayInteractionAudit.test.ts — Phase 0 → Phase 1/2 source contracts for
 * the product-wide interaction & overlay experience round (2026-12-19).
 *
 * The audit (see the round report) established:
 *   1. ONE escape discipline (escapeStack) for ModalShell + useOverlayBehavior
 *      + bespoke overlays — a child overlay never closes its parent.
 *   2. Nested surfaces take a rung STRICTLY above their parent (no same-rung
 *      stacking by DOM order — the composer-behind-the-drawer defect class).
 *   3. The shared behaviour contract (trap + scroll lock + stacked Escape)
 *      applies to the drawers that lacked it.
 *   4. Chunk 3 — unit-scoped messaging opens as a nested drawer with the
 *      recipient LOCKED to the unit's tenancy-resolved resident.
 *   5. Chunk 4 — the payment inspection tray is status-first, offers only
 *      state-valid actions, and material corrections capture a reason.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

describe('Phase 1 — shared overlay behaviour', () => {
    it('ModalShell and useOverlayBehavior close via the shared escape stack', () => {
        expect(read('src/overlays/primitives/ModalShell.tsx')).toContain('pushEscapeHandler');
        expect(read('src/overlays/primitives/useOverlayBehavior.ts')).toContain('pushEscapeHandler');
    });

    it('ModalShell has ONE scroll owner (the card body, not the wrapper)', () => {
        const shell = read('src/overlays/primitives/ModalShell.tsx');
        expect(shell).toContain("position === 'center'\n      ? 'fixed inset-0 flex items-end sm:items-center justify-center sm:p-4 overflow-hidden'");
    });

    it('the drawers that lacked the contract now trap, lock and stack-escape', () => {
        for (const f of [
            'src/components/details/units/UnitsCardsView.tsx',
            // ServiceChargeBars is covered via the shared SubDrawer primitive
            // (2026-12-19 unit-drawer uniformity round) — asserted below.
            'src/components/modals/ReceiptModal.tsx',
            'src/components/modals/OnboardUnitLedgerModal.tsx',
        ]) {
            expect(read(f)).toContain('useOverlayBehavior');
        }
    });


    // PHASE 3 (DockedModal unification): the dock no longer carries its own
    // behaviour wiring — its chrome IS ModalShell now, which provides trap,
    // scroll lock and stacked Escape natively. The pin asserts the stronger
    // contract (shared shell + dock's governed rung), which implies the old
    // one.
    it('the ALOA dock renders through ModalShell position=right at the docked rung', () => {
        const dock = read('src/components/modals/DockedModal.tsx');
        expect(dock).toContain('<ModalShell');
        expect(dock).toContain('position="right"');
        expect(dock).toContain('zTier={Z_TIERS.docked}');
        expect(dock).toContain('confirmClose={runCloseGuard}');
        expect(dock).not.toContain('useOverlayBehavior');
    });


    it('unit-drawer uniformity (2026-12-19): both sub-drawers ride the shared primitive', () => {
        const primitive = read('src/overlays/primitives/SubDrawer.tsx');
        expect(primitive).toContain('useOverlayBehavior');
        expect(primitive).toContain('createPortal(');
        // Quick Payment no longer registers the contract itself — SubDrawer owns it.
        const bars = read('src/components/details/ServiceChargeBars.tsx');
        expect(bars).toContain('SubDrawer');
    });

    it('gates that opened FROM a modal are portaled and raised (D1/D2)', () => {
        const conflict = read('src/components/modals/ConflictReviewDialog.tsx');
        expect(conflict).toContain('createPortal(');
        expect(conflict).toContain('Z_CLASS.modalRaised');
        expect(conflict).not.toContain('Z_CLASS.panelOverlay');
        const gate = read('src/components/modals/SoftGateModal.tsx');
        expect(gate).toContain('createPortal(');
        expect(gate).toContain('Z_CLASS.modalRaised');
    });

    it('the raw z-40/z-50 legacy overlays now take named tiers (D4-D7)', () => {
        const migrated: Array<[string, RegExp]> = [
            ['src/components/details/TrustAccountTab.tsx', /fixed inset-0 z-50/],
            ['src/components/atrium/LedgerManager.tsx', /fixed inset-0 z-50/],
            ['src/components/atrium/VacancyPipeline.tsx', /fixed inset-0 z-50/],
            ['src/components/atrium/ServiceChargeMonitor.tsx', /fixed inset-0 z-50|Z_CLASS\.siteOverlay/],
            ['src/components/details/PropertyTrackingView.tsx', /bg-black\/50 z-50/],
            ['src/components/settings/TemplatesSettings.tsx', /fixed inset-0 z-50/],
            ['src/components/portal/SetupPassword.tsx', /fixed inset-0 z-50/],
            ['src/components/indexer/AloaXView.tsx', /fixed inset-0 z-50/],
            ['src/components/reports/CaseManagementReports.tsx', /fixed inset-0 z-50/],
            ['src/components/atrium/AutomationCenter.tsx', /right-0 z-50/],
            ['src/components/settings/SettingsView.tsx', /fixed inset-0 z-50/],
            ['src/components/tenant/TenantPortal/PortalNav.tsx', /fixed inset-0 z-40|bottom-0 inset-x-0 z-30/],
            ['src/components/portal/ServiceTypePicker.tsx', /fixed inset-0 z-40|bottom-0 z-50/],
            ['src/components/research/LawReportsView.tsx', /fixed inset-0 z-40|left-0 z-50/],
            ['src/components/details/DocumentsTab.tsx', /Z_CLASS\.panelOverlay/],
            ['src/components/settings/PortalAccessSettings.tsx', /Z_CLASS\.panelOverlay/],
            ['src/components/documents/HeaderDesigner.tsx', /Z_CLASS\.panelOverlay/],
            ['src/components/FullScreenSearch.tsx', /Z_CLASS\.panelOverlay/],
            ['src/components/InlineMatterReview.tsx', /animate-fade-in-up \$\{Z_CLASS\.panelOverlay\}/],
            ['src/components/CommandPalette.tsx', /Z_CLASS\.palette/],
        ];
        for (const [file, banned] of migrated) {
            expect(read(file)).not.toMatch(banned);
        }
    });

    it('reason-required / audit-critical dialogs no longer dismiss on backdrop (D8)', () => {
        expect(read('src/components/modals/VoidInvoiceModal.tsx'))
            .not.toMatch(/bg-black\/60 p-4`} onClick=\{onClose\}/);
        expect(read('src/components/reports/CaseManagementReports.tsx'))
            .not.toMatch(/bg-black\/60 backdrop-blur-sm animate-fade-in" onClick=\{onClose\}/);
    });

    it('the app skip link uses the generated focus variant (D14)', () => {
        const app = read('src/components/App.tsx');
        // SITE_OVERLAY_FOCUS is the COMPLETE focus class (`focus:z-[300]`);
        // prefixing another `focus:` rendered `focus:focus:z-[300]`, which
        // Tailwind never generated — the skip link stayed at z-auto. The
        // interpolation is now the whole token (same contract as the site
        // shells' D14 pin in websiteRepositioning).
        expect(app).toContain('${SITE_OVERLAY_FOCUS}');
        expect(app).not.toContain('focus:${SITE_OVERLAY_FOCUS}');
        expect(app).toContain('SITE_OVERLAY_FOCUS }');
    });

    it('receipts sit at modalPeak — above the nested drawer they open from', () => {
        const receipt = read('src/components/modals/ReceiptModal.tsx');
        expect(receipt).toContain('Z_CLASS.modalPeak');
        expect(receipt).not.toContain('Z_CLASS.modalStack');
    });

    it('TeamMessageModal pins its footer (single scroll owner, D11)', () => {
        const modal = read('src/components/modals/TeamMessageModal.tsx');
        expect(modal).toContain('max-h-[90vh] flex flex-col border');
        expect(modal).not.toContain('max-h-[90vh] overflow-y-auto flex flex-col');
    });
});

describe('Chunk 3 — ATRIUM unit messaging', () => {
    it('the composer has a drawer presentation on the nestedDrawer rung (via the shared SubDrawer primitive)', () => {
        const compose = read('src/components/atrium/ComposeModal.tsx');
        expect(compose).toContain("presentation = 'center'");
        // The rungs moved into the primitive; the composer selects them by tier.
        expect(compose).toContain('<SubDrawer');
        expect(compose).toContain('tier="nestedDrawer"');
        const primitive = read('src/overlays/primitives/SubDrawer.tsx');
        expect(primitive).toContain('Z_CLASS.nestedDrawerVeil');
        expect(primitive).toContain('Z_CLASS.nestedDrawer');
    });

    it('unit-scoped compose locks the recipient — no search, no Add more', () => {
        const compose = read('src/components/atrium/ComposeModal.tsx');
        expect(compose).toContain("To — this unit's resident");
        expect(compose).toContain('>Locked</span>');
        expect(compose).toContain('isUnitLocked ? (\n              <div>');
        // The chip picker is conditionally rendered — locked mode never mounts it
        expect(compose).toMatch(/\) : \(\s*\n\s*<div ref=\{dropdownRef\} className="relative">/);
        expect(compose).toContain('propertyId: lr.propertyId');
        expect(compose).toContain('isExistingTenant: true');
    });

    it('the prefill carries the tenancy-resolved locked recipient (not the unit label)', () => {
        const pdv = read('src/components/details/PropertyDetailView.tsx');
        expect(pdv).toContain('tenancyStatus?.[String(unit.id)]');
        expect(pdv).toContain('active?.tenantName || d.tenantName');
        expect(pdv).toContain('lockedRecipient: {');
        expect(pdv).toContain('portalUserId: active?.tenantUserId || undefined');
    });

    it('the cards drawer flags compose as from-drawer; console stays centre', () => {
        const cards = read('src/components/details/units/UnitsCardsView.tsx');
        expect(cards).toContain("actions.onCompose(unit, d, { fromDrawer: true })");
        const uc = read('src/components/details/units/UnitsConsole.tsx');
        expect(uc).toContain('opts?: { fromDrawer?: boolean }');
        const pdv = read('src/components/details/PropertyDetailView.tsx');
        expect(pdv).toContain("opts?.fromDrawer ? 'drawer' : 'center'");
        expect(pdv).toContain('presentation={composePresentation}');
    });

    it('compose Escape is stack-aware and in-progress sends are protected', () => {
        const compose = read('src/components/atrium/ComposeModal.tsx');
        expect(compose).toContain('pushEscapeHandler(() => { if (!loading) onClose(); })');
        expect(compose).toContain('onClick={loading ? undefined : onClose}');
    });

    it('compose has ONE pinned footer across all three steps', () => {
        const compose = read('src/components/atrium/ComposeModal.tsx');
        expect(compose).toContain('flex-shrink-0 border-t border-slate-200 dark:border-zinc-700 p-4 sm:px-5 bg-slate-50/70 dark:bg-zinc-900/80 flex gap-3');
        expect(compose).toMatch(/step === 'preview' && \(<>/);
        expect(compose).toMatch(/step === 'result' && \(<>/);
    });
});

describe('Chunk 4 — payment inspection tray', () => {
    const bars = read('src/components/details/ServiceChargeBars.tsx');

    it('is status-first: summary leads, actions follow, history/source/policy below', () => {
        // Unique markers (the file header comment mentions some of these
        // phrases too — 'Source Record' uses lastIndexOf to hit the tray body).
        const summary = bars.indexOf('1. Status-first summary');
        const record = bars.indexOf('Record Payment Status');
        const history = bars.indexOf('Payment History ·');
        const source = bars.lastIndexOf('Source Record');
        const policy = bars.indexOf('Late Payment Policy');
        expect(summary).toBeGreaterThan(-1);
        expect(summary).toBeLessThan(record);
        expect(record).toBeLessThan(history);
        expect(history).toBeLessThan(source);
        expect(source).toBeLessThan(policy);
    });

    it('the receipt action sits with the summary, not at the very bottom', () => {
        const summary = bars.indexOf('1. Status-first summary');
        const receipt = bars.indexOf('Generate Receipt');
        const source = bars.lastIndexOf('Source Record');
        expect(receipt).toBeGreaterThan(summary);
        expect(receipt).toBeLessThan(source);
    });

    it('offers only state-valid actions (no no-op Paid On Time on settled records)', () => {
        expect(bars).toContain('{!isSettled && (\n                        <div>\n                            <p className="text-xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-2">\n                                Record Payment Status');
        expect(bars).toContain("const isSettled = period.status === 'paid' || period.status === 'late' || period.status === 'advance_paid';");
        // advance box hidden for settled cycles (no double-settle)
        expect(bars).toContain('{!isSettled && (\n                    <div className="p-4 rounded-lg bg-blue-50');
    });

    it('corrections are explicit, reason-captured and audited (ledger stays authoritative)', () => {
        expect(bars).toContain('CORRECTION_TARGETS');
        expect(bars).toContain("Reason for correction (required)");
        expect(bars).toContain('isCorrection: true');
        expect(bars).toContain('Status correction:');
        expect(bars).toContain('The ledger remains authoritative');
        expect(bars).toContain('<Textarea');
        expect(bars).toContain('applyCorrection');
    });

    it('the tray takes the nestedDrawer rung when hosted in the unit drawer (D13, via the shared SubDrawer primitive)', () => {
        expect(bars).toContain("tier?: 'drawer' | 'nestedDrawer'");
        expect(bars).toContain("tier={nestedInDrawer ? 'nestedDrawer' : 'drawer'}");
        expect(bars).toContain('<SubDrawer');
        expect(bars).toContain('tier={tier}');
        const primitive = read('src/overlays/primitives/SubDrawer.tsx');
        expect(primitive).toContain('Z_CLASS.nestedDrawerVeil');
        const band = read('src/components/details/units/UnitDetailBand.tsx');
        expect(band).toContain('nestedInDrawer={nestedInDrawer}');
        const cards = read('src/components/details/units/UnitsCardsView.tsx');
        expect(cards).toContain('nestedInDrawer={true}');
    });

    it('persisted status rows never carry the derived hasDemandRecord flag (unchanged contract)', () => {
        expect(bars).toContain('const { hasDemandRecord: _derived, ...storedRow } = updated;');
    });
});
