/**
 * conversationsFinancialsRefinement.test.ts — regression pins for the
 * 2026-12-17 owner brief (ChatGPT Brief 1: Conversations and Financials
 * Refinement).
 *
 * Covers, by source contract:
 *   1. Conversations terminology — page heading "Conversations", first
 *      sub-tab "Messages", tab order Messages | Notices | Scheduled | Sent,
 *      /messaging route + internal 'inbox' keys preserved, palette entry
 *      finds both names.
 *   2. React #310 — VacancyPipeline keeps every hook BEFORE the loading
 *      early-return (the root cause of the hook-count crash).
 *   3. Financials focus — Vacancies / Reminder Rules / Maintenance /
 *      Residents are gone from BillingView; the money tabs remain; the
 *      Reminder-Rules deep link now lands on Conversations → Scheduled;
 *      AutomationCenter renders there for property firms.
 *   4. Komplete executive totals — Combined assets / liabilities / net
 *      strip exists, is gated to unified+combined, and states its
 *      composition + the trust exclusion.
 *   5. PP Sheets boundary — the three adapters build provenance-carrying
 *      snapshot datasets; no spreadsheet engine exists.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildReportDataset,
  buildLedgerDataset,
  buildReconciliationDataset,
} from '../../src/sheets/adapters';
import { sheetsColumnKeys, sheetsColumnLabels } from '../../src/sheets/contract';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, '../..');
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf-8');

describe('1 — Conversations terminology', () => {
    const view = read('src/components/MessagesView.tsx');

    it('the page heading is "Conversations"', () => {
        expect(view).toMatch(/<h2[^>]*>\s*Conversations\s*<\/h2>/);
    });

    it('the first sub-tab is labelled "Messages" (Messages | Notices | Scheduled | Sent)', () => {
        expect(view).toMatch(/setActiveTab\('inbox'\)/);
        expect(view).toMatch(/<span className="hidden sm:inline">Messages<\/span>/);
        expect(view).toMatch(/<span className="hidden sm:inline">Notices<\/span>/);
        expect(view).toMatch(/<span className="hidden sm:inline">Scheduled<\/span>/);
        expect(view).toMatch(/<span className="hidden sm:inline">Sent<\/span>/);
        // order: inbox button block before notices before scheduled before outbox
        const inbox = view.indexOf("onClick={() => setActiveTab('inbox')}");
        const notices = view.indexOf("onClick={() => setActiveTab('notices')}");
        const scheduled = view.indexOf("onClick={() => setActiveTab('scheduled')}");
        const sent = view.indexOf("onClick={() => setActiveTab('outbox')}");
        expect(inbox).toBeGreaterThan(-1);
        expect(inbox).toBeLessThan(notices);
        expect(notices).toBeLessThan(scheduled);
        expect(scheduled).toBeLessThan(sent);
    });

    it('internal compatibility is preserved — /messaging view key and inbox tab key untouched', () => {
        expect(view).toContain("type MessagingTab = 'inbox' | 'notices' | 'scheduled' | 'outbox'");
        // the app registry keeps view: 'messaging' with both search keywords
        const registry = read('src/workspace/appRegistry.ts');
        expect(registry).toMatch(/view: 'messaging'/);
        expect(registry).toMatch(/label: 'Conversations'/);
        expect(registry).toMatch(/keywords: \['messages', 'conversations'/);
    });

    it('the command palette navigates for BOTH search names', () => {
        const palette = read('src/components/CommandPalette.tsx');
        expect(palette).toMatch(/Go to Conversations \(Messages\)/);
        expect(palette).toMatch(/navigateTo\('messaging'\)/);
    });
});

describe('2 — React #310 (hook order) fix in the Financials tree', () => {
    const src = read('src/components/atrium/VacancyPipeline.tsx');

    it('every hook call precedes the loading early-return', () => {
        const earlyReturn = src.indexOf('if (isPipelineLoading) {');
        expect(earlyReturn).toBeGreaterThan(-1);
        const body = src.slice(0, earlyReturn);
        // the two useMemos that used to sit AFTER the early return are above it
        expect(body).toMatch(/const byStage = useMemo\(/);
        expect(body).toMatch(/const conversionRate = useMemo\(/);
        // and nothing below the early return (within the component) calls a hook
        const after = src.slice(earlyReturn);
        expect(after).not.toMatch(/^\s{2}const \w+ = use[A-Z]/m);
    });

    it('MessagesView keeps its render guard AFTER all hooks (the #310 convention comment + guard order)', () => {
        const view = read('src/components/MessagesView.tsx');
        // the file documents the rule that bit us once already
        expect(view).toMatch(/Do NOT early-return before hooks/);
        // the main component's guard sits in the RENDER section, after hooks
        const renderMarker = view.indexOf('RENDER: Unified Messaging Hub');
        const guard = view.indexOf('if (!currentUser) return null;', renderMarker);
        expect(renderMarker).toBeGreaterThan(-1);
        expect(guard).toBeGreaterThan(renderMarker);
    });
});

describe('3 — Financials focus (remove non-financial tabs)', () => {
    const billing = read('src/components/BillingView.tsx');

    it('the four non-financial tabs are gone from the tab list, type and URL params', () => {
        expect(billing).not.toMatch(/\{ id: 'vacancies', label: 'Vacancies'/);
        expect(billing).not.toMatch(/\{ id: 'automations', label: 'Reminder Rules'/);
        expect(billing).not.toMatch(/\{ id: 'maintenance', label: 'Maintenance'/);
        expect(billing).not.toMatch(/\{ id: 'residents', label: 'Residents'/);
        expect(billing).not.toContain("'vacancies' | 'automations'");
        expect(billing).not.toContain("'maintenance' | 'residents'");
        // render blocks removed
        expect(billing).not.toMatch(/activeTab === 'vacancies'/);
        expect(billing).not.toMatch(/activeTab === 'automations'/);
        expect(billing).not.toMatch(/activeTab === 'maintenance'/);
        expect(billing).not.toMatch(/activeTab === 'residents'/);
        // imports removed (the components live on elsewhere, just not here)
        expect(billing).not.toMatch(/import VacancyPipeline/);
        expect(billing).not.toMatch(/import AutomationCenter/);
        expect(billing).not.toMatch(/import \{ MaintenanceQueue \}/);
        expect(billing).not.toMatch(/import ResidentDirectory/);
    });

    it('the money tabs remain: overview, invoices, charges & fees, payments, proofs, reconciliation, reports, tax', () => {
        expect(billing).toMatch(/\{ id: 'overview', label: 'Overview'/);
        expect(billing).toMatch(/\{ id: 'invoices', label: 'Invoices & Demands'/);
        expect(billing).toMatch(/\{ id: 'revenue', label: 'Charges & Fees'/);
        expect(billing).toMatch(/\{ id: 'payments', label: 'Payments & Receipts'/);
        expect(billing).toMatch(/\{ id: 'inbox', label: 'Payment Proofs'/);
        expect(billing).toMatch(/\{ id: 'reconcile', label: 'Reconciliation'/);
        expect(billing).toMatch(/\{ id: 'reports', label: 'Reports'/);
        expect(billing).toMatch(/\{ id: 'tax', label: 'Tax & Compliance'/);
    });

    it('the Billing Monitor render survived the surgery', () => {
        expect(billing).toMatch(/activeTab === 'monitor' && productScope !== 'property' && <BillingMonitorView \/>/);
    });

    it('the Reminder-Rules deep link now lands on Conversations → Scheduled', () => {
        const settings = read('src/components/settings/AutomationSettings.tsx');
        expect(settings).toMatch(/navigateTo\('messaging', null, \{ initialTab: 'scheduled' \}\)/);
        expect(settings).not.toMatch(/billingTab: 'automations'/);
    });

    it('property automations render inside the Conversations Scheduled tab (property/unified firms only)', () => {
        const tab = read('src/components/messaging/ScheduledTab.tsx');
        expect(tab).toMatch(/import AutomationCenter from '\.\.\/atrium\/AutomationCenter'/);
        expect(tab).toMatch(/showPropertyAutomations && \(/);
        expect(tab).toMatch(/const stIsProperty = useIsProperty\(\);/);
    });

    it('legacy deep links to removed tabs fall through safely (no tab id leak into the valid set)', () => {
        expect(billing).toContain("'overview', 'invoices', 'revenue', 'payments',");
        expect(billing).toContain("'inbox', 'reconcile', 'reports', 'recovery', 'monitor', 'trust', 'tax',");
    });
});

describe('4 — Komplete combined executive totals', () => {
    const billing = read('src/components/BillingView.tsx');

    it('the executive strip exists with the three tiles', () => {
        expect(billing).toContain('Combined executive position — Legal + Property');
        expect(billing).toContain('Combined assets');
        expect(billing).toContain('Combined liabilities');
        expect(billing).toContain('Net position');
    });

    it('is gated to unified firms in the Combined scope only', () => {
        expect(billing).toMatch(/isUnified && productScope === 'combined'/);
    });

    it('states its composition and the trust exclusion (no invented figures)', () => {
        expect(billing).toMatch(/Trust account balances \(client money\) are reported separately/);
        expect(billing).toMatch(/origin-partitioned records/);
    });

    it('liabilities are deposits actually collected (cleared + refundable types)', () => {
        expect(billing).toMatch(/e\.status === 'cleared' && refundableKeys\.has/);
        expect(billing).toMatch(/t\.refundable/);
    });
});

describe('5 — Charges & Fees monitor expansion (brief §5.1)', () => {
    const monitor = read('src/components/atrium/ServiceChargeMonitor.tsx');

    it('is renamed and spans every property charge category', () => {
        expect(monitor).toMatch(/Service Charge & Property Fees/);
        expect(monitor).toMatch(/Service charges, base rent, caution deposits and other property fees/);
    });

    it('has a registry-driven category filter and the ledger-charges section', () => {
        expect(monitor).toMatch(/FilterChipBar/);
        expect(monitor).toMatch(/categoryFilter/);
        expect(monitor).toMatch(/Ledger charges — rent, deposits &(amp;)? other fees/);
        expect(monitor).toMatch(/Open Financial Ledger/);
    });

    it('Add Charge supports BOTH kinds: recurring service charge and one-time ledger charge', () => {
        expect(monitor).toMatch(/chargeKind, setChargeKind\] = useState<'service' | 'ledger'>\('service'\)/);
        expect(monitor).toMatch(/Recurring \(service charge\)/);
        expect(monitor).toMatch(/One-time \(ledger charge\)/);
        expect(monitor).toMatch(/addLedgerEntry/);
        // idempotent ledger writes only
        expect(monitor).toMatch(/idempotencyKey: uuidv4\(\)/);
    });
});

describe('6 — Tax compliance: guided workflows + grouped source records', () => {
    const console = read('src/components/TaxComplianceConsole.tsx');

    it('the guided workflow section exists with statuses, checklists and audit history', () => {
        expect(console).toContain('Guided compliance workflows');
        expect(console).toMatch(/awaiting_information/);
        expect(console).toMatch(/ready_for_review/);
        expect(console).toContain('Audit history');
        expect(console).toMatch(/obligationDisplay/);
        expect(console).toMatch(/'Overdue' : OBLIGATION_STATUS_LABEL/);
    });

    it('grouped, searchable source records replace the flat scroll', () => {
        expect(console).toMatch(/groupedCandidates/);
        expect(console).toMatch(/Search source records/);
        expect(console).toMatch(/byProperty/);
        expect(console).toContain('Property not specified on the record');
        // plain-language labels
        expect(console).toContain("ledger_entry: 'Property ledger — rent, deposits & fees'");
    });

    it('the backend groups ledger candidates by property and unit', () => {
        const backend = read('convex/taxCompliance.ts');
        expect(backend).toMatch(/propertyId: row\.propertyId/);
        expect(backend).toMatch(/propertyName: propertyName\(/);
        expect(backend).toMatch(/unitId: row\.unitId/);
        expect(backend).toMatch(/chargeType: row\.type/);
    });

    it('the schema carries the tax_obligations table with the verification basis', () => {
        const schema = read('convex/schema.ts');
        expect(schema).toContain('tax_obligations: defineTable({');
        expect(schema).toMatch(/verificationBasis: v\.string\(\)/);
        expect(schema).toMatch(/template_unverified/);
    });
});

describe('7 — PP Sheets integration boundary (no engine, modular contract)', () => {
    it('report datasets carry provenance + snapshot mode, columns in order', () => {
        const reports = {
            rentRoll: [
                { unitLabel: 'Unit 1 · 12 Awolowo Rd', status: 'occupied', leaseActive: true, tenantName: 'Chidi O.', rent: 1_500_000, frequency: 'Monthly', leaseStart: '2026-01-01', leaseEnd: '2026-12-31', lastPaymentAt: 1766000000000, lastPaymentAmount: 1_500_000, lastPaymentRef: 'PS-1' },
            ],
        };
        const ds = buildReportDataset('rentRoll', reports);
        expect(ds.provenance.mode).toBe('snapshot');
        expect(ds.provenance.module).toBe('reports');
        expect(ds.provenance.source).toBe('rentRoll');
        expect(typeof ds.provenance.generatedAt).toBe('string');
        expect(sheetsColumnKeys(ds)).toEqual(['unitLabel', 'status', 'leaseActive', 'tenantName', 'rent', 'frequency', 'leaseStart', 'leaseEnd', 'lastPaymentAt', 'lastPaymentAmount', 'lastPaymentRef']);
        expect(ds.rows[0].tenantName).toBe('Chidi O.');
        expect(sheetsColumnLabels(ds)[0]).toBe('Unit');
    });

    it('the ledger adapter snapshots the SAME rows the view shows', () => {
        const entries = [
            { timestamp: 1766000000000, unitId: 'unit-1', type: 'deposit', description: 'Initial Caution Deposit - Unit 1', amount: 200000, status: 'cleared', channel: 'Bank Transfer', paymentRef: 'R-1', period: '2026' },
            { timestamp: 1766100000000, unitId: 'unit-2', type: 'rent', description: 'January rent', amount: 150000, status: 'pending', channel: 'Bank Transfer' },
        ];
        const ds = buildLedgerDataset(entries);
        expect(ds.provenance.module).toBe('ledger');
        expect(ds.rows).toHaveLength(2);
        expect(ds.rows[0].type).toBe('deposit');
        expect(ds.rows[1].status).toBe('pending');
        expect(sheetsColumnKeys(ds)).toContain('period');
    });

    it('the reconciliation adapter snapshots the unallocated queue (proofs + credits)', () => {
        const queue = {
            unmatchedProofs: [{ _id: 'p1', paystackReference: 'PS-9', description: 'Transfer ₦450k', amount: 450000, status: 'approved', createdAt: 1766000000000 }],
            creditsWaiting: [{ _id: 'c1', amount: 50000, description: 'Overpayment credit' }],
        };
        const ds = buildReconciliationDataset(queue);
        expect(ds.provenance.module).toBe('reconciliation');
        expect(ds.rows).toHaveLength(2);
        expect(ds.rows[0].kind).toBe('Unmatched payment proof');
        expect(ds.rows[1].kind).toBe('Credit waiting to be applied');
    });

    it('every adapter value is verbatim — no recomputation', () => {
        const entries = [{ timestamp: 1766000000000, unitId: 'u', type: 'rent', amount: 123456.78, status: 'cleared' }];
        const ds = buildLedgerDataset(entries);
        expect(ds.rows[0].amount).toBe(123456.78);
    });

    it('the existing report export flows through the adapter (no inline exporters left)', () => {
        const console = read('src/components/atrium/FinancialReportsConsole.tsx');
        expect(console).toMatch(/buildReportDataset\(active, reports\)/);
        expect(console).toMatch(/sheetsColumnKeys\(currentDataset\)/);
        // and no spreadsheet engine was smuggled in
        expect(read('src/sheets/contract.ts')).not.toMatch(/<table|formula|SUM\(/i);
    });
});
