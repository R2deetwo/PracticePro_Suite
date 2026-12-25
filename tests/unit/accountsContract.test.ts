/**
 * Accounts contract pins (brief §1.1, §3.1, §7-A).
 *
 * Two classes of regression that unit behaviour tests cannot reach without a
 * Convex backend:
 *   1. the resolution drawer's Convex query arguments — the missing bearer
 *      token was the exact cause of the Resolve crash, and a source pin is
 *      the only way to assert it at the call site;
 *   2. the user-facing Financials → Accounts rename, so a future edit cannot
 *      quietly reintroduce the old name in navigation, breadcrumbs or help.
 *
 * Source pins are the established repo pattern (see productPolicy.test.ts).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';

const repoRoot = resolvePath(__dirname, '../..');
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf-8');

describe('InvoiceResolutionDrawer — authentication arguments (brief §1.1)', () => {
    const drawer = read('src/components/modals/InvoiceResolutionDrawer.tsx');

    it('passes the bearer session token to the follow-up query', () => {
        // The query args helper must carry the verified session credential.
        expect(drawer).toMatch(/sessionToken/);
        expect(drawer).toMatch(/targetType:\s*'invoice'/);
        expect(drawer).toMatch(/targetId:/);
    });

    it('supplies the firm id, so the query is firm-scoped', () => {
        expect(drawer).toMatch(/firmId/);
    });

    it('never infers identity from an email address alone', () => {
        // The follow-up query args are built by ONE helper, and that helper
        // must carry the verified session credential — an email alone is
        // never an acceptable substitute.
        const followUpArgs = drawer.match(/followUpQueryArgs = \(firmId[^]*?\)\s*=>\s*\(([^]*?)\);/);
        expect(followUpArgs).toBeTruthy();
        expect(followUpArgs![1]).toMatch(/sessionToken/);
        // And the call site passes the bearer token through.
        expect(drawer).toMatch(/followUpQueryArgs\(firmId, invoiceId, bearerToken \?\? undefined, currentUser\?\.email \?\? undefined\)/);
    });

    it('isolates every supplementary query behind an error boundary', () => {
        expect(drawer).toMatch(/SectionErrorBoundary sectionName="Invoice follow-up status"/);
        expect(drawer).toMatch(/SectionErrorBoundary sectionName="Invoice transaction history"/);
    });

    it('blocks dismissal while a financial mutation is in flight', () => {
        expect(drawer).toMatch(/if \(event\.key !== 'Escape' \|\| busy\) return;/);
        expect(drawer).toMatch(/if \(!busy\) onClose\(\)/);
    });
});

describe('user-facing Financials → Accounts rename (brief §3.1)', () => {
    it('names the module Accounts in the Modern workspace app registry', () => {
        const registry = read('src/workspace/appRegistry.ts');
        expect(registry).toMatch(/label: 'Accounts'/);
        expect(registry).not.toMatch(/label: 'Financials'/);
    });

    it('names the module Accounts in the Classic sidebar and bottom nav', () => {
        expect(read('src/components/Sidebar.tsx')).toMatch(/view: 'billing', text: 'Accounts'/);
        expect(read('src/components/BottomNav.tsx')).toMatch(/view: 'billing', text: 'Accounts'/);
    });

    it('uses the Accounts page heading and the approved description', () => {
        const billing = read('src/components/BillingView.tsx');
        expect(billing).toMatch(/>Accounts<\/h2>/);
        expect(billing).toMatch(/Manage invoices, demands, collections, receipts, property charges, reconciliations and financial reports\./);
    });

    it('renames breadcrumbs back to Accounts', () => {
        expect(read('src/components/details/InvoiceDetailView.tsx')).toMatch(/Back to Accounts/);
        expect(read('src/components/details/ReceiptDetailView.tsx')).toMatch(/Back to Accounts/);
        expect(read('src/components/details/InvoiceDetailView.tsx')).not.toMatch(/Back to Financials/);
    });

    it('renames the Help Centre references', () => {
        const help = read('src/components/HelpView.tsx');
        expect(help).not.toMatch(/<strong>Financials<\/strong>/);
        expect(help).toMatch(/<strong>Accounts<\/strong>/);
    });

    it('keeps the internal billingTab / FinancialsTab identifiers (no risky rename)', () => {
        const billing = read('src/components/BillingView.tsx');
        expect(billing).toMatch(/type FinancialsTab/);
        expect(billing).toMatch(/billingTab/);
    });
});

describe('Accounts KPI contract (brief §3.2–3.4)', () => {
    const billing = read('src/components/BillingView.tsx');

    it('shows the naira symbol on the money KPI cards', () => {
        expect(billing).toMatch(/data-testid="kpi-collected"><NairaSymbol \/>/);
        expect(billing).toMatch(/data-testid="kpi-outstanding"><NairaSymbol \/>/);
    });

    it('labels the collection period', () => {
        expect(billing).toMatch(/\{CURRENT_MONTH_PERIOD_LABEL\}/);
    });

    it('scopes BOTH sides of Collected to the same period', () => {
        expect(billing).toMatch(/status === InvoiceStatus\.Paid && isInCurrentMonth\(i\.paidDate\)/);
        expect(billing).toMatch(/status === 'cleared' && isInCurrentMonth\(e\.timestamp\)/);
    });

    it('derives Defaults from the recovery classification, not a legacy boolean', () => {
        expect(billing).toMatch(/buildRecoveryItems\(/);
        expect(billing).toMatch(/countRecoveryItems\(recoveryItems\)/);
        expect(billing).not.toMatch(/isDefaulter && \(d\.daysOverdue \?\? 0\) > 14/);
    });

    it('makes all four KPI cards actionable', () => {
        expect(billing).toMatch(/billingTab: 'recovery'/);
        expect(billing).toMatch(/billingTab: 'invoices', invoiceStatusFilter: 'Open'/);
        expect(billing).toMatch(/billingTab: 'payments'/);
        const cards = billing.match(/data-testid="kpi-(collected|outstanding|defaults|invoices)"/g) || [];
        expect(cards.length).toBe(4);
    });

    it('opens unpaid and partially paid obligations from Outstanding', () => {
        expect(billing).toMatch(/statusFilter === 'Open'/);
        expect(billing).toMatch(/InvoiceStatus\.PartiallyPaid/);
    });
});
