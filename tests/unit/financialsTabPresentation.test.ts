/**
 * financialsTabPresentation.test.ts — the S3 §4.3 Financials presentation
 * contract (approved in the Phase 3 navigation round, 2026-12-18).
 *
 * The default tab row per product is Overview · Invoices & Demands ·
 * Payments & Receipts · Charges & Fees · Reports; the specialist tabs
 * (Payment Proofs, Reconciliation, Billing Monitor, Trust, Tax) fold under
 * a "More" disclosure. NAVIGATION-LEVEL ONLY: every tab id and deep link
 * is unchanged.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolve(here, '../../src'))
    ? resolve(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');

const BILLING = 'src/components/BillingView.tsx';

describe('S3 §4.3: Financials five-tab default presentation', () => {
    const billing = read(BILLING);

    it('the primary row order is Overview · Invoices · Payments · Charges & Fees · Reports', () => {
        expect(billing).toContain(
            "const PRIMARY_TAB_ORDER: FinancialsTab[] = ['overview', 'invoices', 'payments', 'revenue', 'reports'];"
        );
        // The bar renders the primary list, not the raw scope list — and the
        // tab chrome is ONE shared renderer for both rows.
        expect(billing).toContain('{primaryTabs.map((tab) => renderTabButton(tab))}');
        expect(billing).toContain('{specialistTabs.map((tab) => renderTabButton(tab, true))}');
        expect(billing).toContain('const renderTabButton');
        expect(billing).not.toContain('{tabs.map((tab) => (');
    });

    it('specialist tabs fold under an accessible More disclosure', () => {
        expect(billing).toContain('const specialistTabs = useMemo(() => tabs.filter(t => !PRIMARY_TAB_ORDER.includes(t.id)), [tabs]);');
        expect(billing).toContain('aria-expanded={showSpecialistRow}');
        expect(billing).toContain('aria-label="Specialist financial tabs"');
    });

    it('a deep-linked specialist tab is never hidden — the disclosure auto-opens', () => {
        expect(billing).toContain('const specialistActive = specialistTabs.some(t => t.id === activeTab);');
        expect(billing).toContain('const showSpecialistRow = moreTabsOpen || specialistActive;');
    });

    it('every tab id still exists — deep links and routes unchanged', () => {
        for (const id of ['overview', 'invoices', 'revenue', 'payments', 'inbox', 'reconcile', 'reports', 'monitor', 'trust', 'tax']) {
            expect(billing).toContain(`id: '${id}'`);
        }
        // The emailed deep-link allowlist is untouched (the old removed ids
        // stay removed; the ten live ids stay valid).
        const emailActions = read('src/utils/emailActions.ts');
        for (const id of ['overview', 'invoices', 'revenue', 'payments', 'inbox', 'reconcile', 'reports', 'monitor', 'trust', 'tax']) {
            expect(emailActions).toContain(`'${id}'`);
        }
    });
});
