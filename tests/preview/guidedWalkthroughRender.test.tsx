/**
 * guidedWalkthroughRender.test.tsx — dual-mode UX (owner direction
 * 2026-12-17): renders the REAL guided components to static markup with
 * convex/react + AuthContext mocked, and pins the walkthrough contract:
 *
 *  1. GuidedWalkthrough renders the progress rail, the plain-language
 *     step body, the "needs you" attention state and the completion card.
 *  2. GuidedReconciliation derives step truth from LIVE query shapes
 *     (all-clear → completion card; an unmatched payment → the inline
 *     match form with the honest "moves no money" note).
 *  3. GuidedTaxReview (legal scope) exposes the starter-checklist
 *     activation (never rates) and the WHT credit-note recorder.
 *  4. ReconciliationConsole defaults to the guided walkthrough and still
 *     renders the mode toggle that reaches the quick tools.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';

// ── Mutable auth state. ────────────────────────────────────────────────────
const mockAuthState = {
    currentUser: { id: 'u-admin', firmId: 'firm-1', email: 'admin@firm1.com', name: 'Ada Admin', role: 'Admin' },
    bearerToken: 'tok-admin',
};

vi.mock('../../src/contexts/AuthContext', () => ({
    useAuth: () => mockAuthState,
}));

// Convex refs are opaque — route fixtures by CALL ORDER per test file.
type QueryQueue = any[];
let queryFixtures: QueryQueue = [];

vi.mock('convex/react', () => ({
    useQuery: (_ref: unknown, args: any) => {
        if (args === 'skip') return undefined;
        return queryFixtures.length ? queryFixtures.shift() : undefined;
    },
    useMutation: () => vi.fn(async () => ({ success: true })),
}));

import { GuidedWalkthrough, type GuidedStep } from '../../src/components/guided/GuidedWalkthrough';
import { ModeToggle } from '../../src/components/guided/useGuidedMode';
import { GuidedReconciliation } from '../../src/components/guided/GuidedReconciliation';
import { GuidedTaxReview } from '../../src/components/guided/GuidedTaxReview';
import { ReconciliationConsole } from '../../src/components/atrium/ReconciliationConsole';

beforeEach(() => {
    mockAuthState.currentUser = { id: 'u-admin', firmId: 'firm-1', email: 'admin@firm1.com', name: 'Ada Admin', role: 'Admin' };
    mockAuthState.bearerToken = 'tok-admin';
    queryFixtures = [];
});

const noop = () => undefined;

describe('GuidedWalkthrough — the shared stepper', () => {
    it('renders the rail, the attention badge and the current step body', () => {
        const steps: GuidedStep[] = [
            { id: 'a', title: 'Step A', plain: 'What step A is for.', status: 'done' },
            {
                id: 'b',
                title: 'Step B',
                plain: 'What step B is for.',
                status: 'attention',
                body: <div>STEP-B-BODY</div>,
            },
            { id: 'c', title: 'Step C', plain: 'What step C is for.', status: 'upcoming' },
        ];
        const html = renderToStaticMarkup(
            React.createElement(GuidedWalkthrough, { title: 'Demo flow', intro: 'Do this, then that.', steps, onExit: noop }),
        );
        expect(html).toContain('Demo flow');
        expect(html).toContain('guided');
        expect(html).toContain('1. Step A');
        expect(html).toContain('3. Step C');
        expect(html).toContain('needs you');
        expect(html).toContain('What step B is for.');
        expect(html).toContain('STEP-B-BODY');
        expect(html).toContain('Switch to the quick tools');
        // Not completed yet — no completion card.
        expect(html).not.toContain('Walkthrough complete');
    });

    it('shows the completion card only when every step is done', () => {
        const steps: GuidedStep[] = [
            { id: 'a', title: 'Step A', plain: 'a', status: 'done' },
            { id: 'b', title: 'Step B', plain: 'b', status: 'done' },
        ];
        const html = renderToStaticMarkup(
            React.createElement(GuidedWalkthrough, { title: 'Demo flow', intro: 'i', steps, onExit: noop }),
        );
        expect(html).toContain('Walkthrough complete — 2 of 2 steps done.');
        expect(html).toContain('Open the quick tools');
    });
});

describe('ModeToggle — the dual-mode switch', () => {
    it('renders both options with the pressed state on the active mode', () => {
        const html = renderToStaticMarkup(
            React.createElement(ModeToggle, { mode: 'guided', onChange: noop }),
        );
        expect(html).toContain('Guide me');
        expect(html).toContain('Quick tools');
        expect(html).toContain('aria-pressed="true"');
        expect(html).toContain('Workflow style: guided walkthrough or quick tools');
    });
});

describe('GuidedReconciliation — walkthrough from live query shapes', () => {
    it('all-clear state → every step done and the completion card replaces step bodies', () => {
        // Call order in the component: queue, reports, charges, matches.
        queryFixtures = [
            { unmatchedProofs: [], creditsWaiting: [] },                 // queue
            [{ ranAt: Date.now(), ok: true, unmatchedSettledProofs: 0, creditsWaiting: 0 }], // reports
            [],                                                          // charges
            [],                                                          // matches
        ];
        const html = renderToStaticMarkup(
            React.createElement(GuidedReconciliation, { firmId: 'firm-1', onExit: noop }),
        );
        expect(html).toContain('Reconciliation, step by step');
        // The rail always lists every step (focus contract: ONE body at a time).
        expect(html).toContain('1. Check the books');
        expect(html).toContain('2. Match settled payments to their charges');
        expect(html).toContain('Walkthrough complete — 4 of 4 steps done.');
        expect(html).toContain('Open the quick tools');
        // No match form when nothing is queued; step bodies are replaced by the completion card.
        expect(html).not.toContain('Which charge was this payment for?');
        expect(html).not.toContain('All books consistent');
    });

    it('an unmatched payment → the checker clears, the match step gets focus with honest wording', () => {
        queryFixtures = [
            {
                unmatchedProofs: [{
                    id: 'proof-1', tenantName: 'Tunde Tenant', amount: 500000,
                    period: 'December 2026', method: 'transfer', settledAt: Date.now(),
                }],
                creditsWaiting: [],
            },
            [{ ranAt: Date.now(), ok: true, unmatchedSettledProofs: 1, creditsWaiting: 0 }],
            [{ _id: 'charge-1', category: 'Service Charge', amount: 1200000, outstandingBalance: 700000, serviceChargeStatus: 'PART_PAID' }],
            [],
        ];
        const html = renderToStaticMarkup(
            React.createElement(GuidedReconciliation, { firmId: 'firm-1', onExit: noop }),
        );
        // The focused step (match) renders its full plain-language body.
        expect(html).toContain('Tunde Tenant');
        expect(html).toContain('Which charge was this payment for?');
        expect(html).toContain('Moves no money — the payment is already booked.');
        expect(html).toContain('kept as the audit trail');
        expect(html).toContain('needs you');
        // Not all done — no completion card.
        expect(html).not.toContain('Walkthrough complete');
    });

    it('loading state renders the honest preparing note (no fabricated steps)', () => {
        queryFixtures = [undefined]; // queue === undefined → loading
        const html = renderToStaticMarkup(
            React.createElement(GuidedReconciliation, { firmId: 'firm-1', onExit: noop }),
        );
        expect(html).toContain('Preparing your walkthrough');
        expect(html).not.toContain('Step 1');
    });
});

describe('GuidedTaxReview — guided tax integration (legal scope)', () => {
    it('no active obligations → the activation step has focus (checklists, never rates)', () => {
        // Component query order: workspace, creditNotes, whtSummary.
        queryFixtures = [
            { obligations: [] },  // getTaxWorkspace
            [],                   // listCreditNotes
            { totalRecordedKobo: 0, totalReconciledKobo: 0, totalDisputedKobo: 0, byClient: [], count: 0 },
        ];
        const html = renderToStaticMarkup(
            React.createElement(GuidedTaxReview, { firmId: 'firm-1', productScope: 'legal', onExit: noop }),
        );
        expect(html).toContain('Taxes, step by step');
        // Focused step 1 — starter CHECKLISTS, explicitly not rates.
        expect(html).toContain('Activate checklist');
        expect(html).toContain('checklist only, no rates seeded');
        expect(html).toContain('needs you');
        // The rail lists the later steps even while their bodies are hidden.
        expect(html).toContain('Record the WHT your clients deducted at source');
        expect(html).toContain('Reconcile the credits against your liabilities');
        // Only ONE body renders at a time — the engine step is hidden for now.
        expect(html).not.toContain('What-if calculator');
        expect(html).not.toContain('Walkthrough complete');
    });

    it('active obligations flip step 1 to done; the engine step takes focus', () => {
        queryFixtures = [
            { obligations: [{ templateKey: 'legal_vat_fees', title: 'VAT on legal fees' }] },
            [],
            { totalRecordedKobo: 0, totalReconciledKobo: 0, totalDisputedKobo: 0, byClient: [], count: 0 },
        ];
        const html = renderToStaticMarkup(
            React.createElement(GuidedTaxReview, { firmId: 'firm-1', productScope: 'legal', onExit: noop }),
        );
        // Step 1 done → its activation body is replaced by the engine step focus.
        expect(html).not.toContain('Activate checklist');
        expect(html).toContain('you are here');
        expect(html).toContain('See exactly what a fee or rent demand attracts');
        expect(html).toContain('What-if calculator');
    });
});

describe('ReconciliationConsole — dual-mode integration', () => {
    it('defaults to the guided walkthrough with the mode toggle present', () => {
        // The console consumes its own four queries first, THEN the guided
        // child consumes four more — 8 fixtures in exact call order:
        // console(queue, matches, reports, charges) + guided(queue, reports, charges, matches).
        queryFixtures = [
            { unmatchedProofs: [], creditsWaiting: [] },  // console queue
            [],                                           // console matches
            [{ ranAt: Date.now(), ok: true, unmatchedSettledProofs: 0, creditsWaiting: 0 }], // console reports
            [],                                           // console charges
            { unmatchedProofs: [], creditsWaiting: [] },  // guided queue
            [{ ranAt: Date.now(), ok: true, unmatchedSettledProofs: 0, creditsWaiting: 0 }], // guided reports
            [],                                           // guided charges
            [],                                           // guided matches
        ];
        const html = renderToStaticMarkup(
            React.createElement(ReconciliationConsole, { firmId: 'firm-1' }),
        );
        expect(html).toContain('Guide me');
        expect(html).toContain('Quick tools');
        expect(html).toContain('Reconciliation, step by step');
        expect(html).toContain('Walkthrough complete — 4 of 4 steps done.');
    });
});
