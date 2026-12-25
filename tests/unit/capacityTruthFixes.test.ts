import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KOMPLETE_TIER, VEGA_TIERS } from '../../src/constants/tiers';

/**
 * C-A — capacity stance "truth fixes" (doc 05 §5), 2026-12-18.
 *
 * Copy-level, zero-restriction changes that make published claims match the
 * product: the Free card stops advertising a locked money hub, Growth opens
 * Financials, Enterprise reads "Custom" in the ONE place it is priced, and
 * the Komplete storage string stops contradicting its own tier field.
 */
const read = (p: string) => readFileSync(resolvePath(dirname(fileURLToPath(import.meta.url)), '..', '..', p), 'utf8');

describe('C-A — the Vega Free card no longer advertises a locked money hub', () => {
    it('the tier features name what Free has, not billing', () => {
        expect(VEGA_TIERS.Core.features.join(' | ')).not.toMatch(/billing/i);
        expect(VEGA_TIERS.Core.features).toContain('Matters, documents, tasks, calendar & contacts');
        // The allowance lines the pricing page pins stay.
        expect(VEGA_TIERS.Core.features).toContain('10 active matters');
    });

    it('the public pricing page says where billing starts', () => {
        const pricing = read('src/sites/vega/sections/VegaPricing.tsx');
        expect(pricing).not.toMatch(/legal billing and ledger/i);
        expect(pricing).toContain('Billing and the money hub start with the first paid plan.');
        expect(pricing).toMatch(/Billing and the money hub\s+start with Growth\./);
        // The assistant's plan walkthrough agrees with the card.
        const fab = read('src/sites/shared/AloaAssistantFab.tsx');
        expect(fab).not.toContain('legal billing & ledger record-keeping');
        expect(fab).toContain('Billing starts with Growth.');
    });
});

describe('C-A — Komplete storage: one statement, no self-contradiction', () => {
    it('the tier field is unlimited and the feature string says so', () => {
        expect(KOMPLETE_TIER.maxCaseFileStorageGb).toBeNull();
        expect(KOMPLETE_TIER.features.join(' | ')).not.toContain('500 GB');
        expect(KOMPLETE_TIER.features).toContain('Shared storage across legal and property — effectively unlimited');
        expect(KOMPLETE_TIER.features).toContain('Unlimited seats');
        // The upgrade modal repeats the tier, never a stale figure.
        const modal = read('src/components/modals/UpgradeModal.tsx');
        expect(modal).not.toContain('500 GB shared storage');
        expect(modal).toContain('Shared storage across legal and property — effectively unlimited');
    });
});

describe('C-A — Enterprise: "Custom" in every place it appears', () => {
    const settings = read('src/components/settings/SubscriptionSettings.tsx');

    it('no hardcoded Enterprise figure survives in the billing panel', () => {
        expect(settings).not.toContain('ENTERPRISE_BASE_PRICE');
        expect(settings).not.toContain('5000000');
        expect(settings).not.toMatch(/price: \d{4,6} \}/);
        expect(settings).not.toMatch(/\+ Buy Extra Seat \(<NairaSymbol/);
        expect(settings).not.toContain('Continue to Payment');
        expect(settings).not.toContain("openModal('paymentGateway', null, {\n                    amount: enterprisePrice");
    });

    it('the Projected Billing breakdown reads Custom and says it is quoted', () => {
        expect(settings).toContain('Priced by quotation — your modules, seat count and billing interval are scoped with sales.');
        expect(settings.match(/>Custom<\/p>/g)?.length).toBeGreaterThanOrEqual(2);
    });

    it('the never-rendered configurator and its handlers are gone', () => {
        expect(settings).not.toContain('const EnterpriseSection');
        expect(settings).not.toContain('handleActivateEnterprise');
        expect(settings).not.toContain('handleToggleModality');
    });
});
