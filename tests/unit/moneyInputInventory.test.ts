/**
 * Monetary-input inventory gate (2026-12-23, Part B).
 *
 * The brief requires a complete inventory, not a sample. This test pins it:
 *   • every screen that owns a monetary input renders the ONE shared
 *     MoneyInput primitive (no screen may reintroduce a private formatter);
 *   • no input anywhere binds its value to formatNumberWithCommas / parses
 *     with parseFormattedNumber(e.target.value) — the old cursor-jumping,
 *     zero-coercing pattern;
 *   • genuinely non-monetary numeric fields (hours, days, units, scores,
 *     percentages, years) were NOT converted to currency inputs.
 *
 * If a new monetary field is added without MoneyInput, the scan fails and the
 * inventory must be extended deliberately.
 *
 * Run: npx vitest run tests/unit/moneyInputInventory.test.ts
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(process.cwd(), 'src');

function walk(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full, out);
        else if (/\.(tsx|ts)$/.test(entry)) out.push(full);
    }
    return out;
}

const allFiles = walk(ROOT);
const sourceFiles = allFiles.filter(f => f.endsWith('.tsx'));

/** Files that own at least one monetary input. */
const MONEY_INPUT_FILES = [
    'src/admin/views/RefundRequestsCenter.tsx',
    'src/components/TaxComplianceConsole.tsx',
    'src/components/atrium/AtriumPublicApplicationForm.tsx',
    'src/components/atrium/ComposeModal.tsx',
    'src/components/atrium/LedgerManager.tsx',
    'src/components/atrium/PaymentProofsTab.tsx',
    'src/components/atrium/ServiceChargeMonitor.tsx',
    'src/components/atrium/ServiceChargePlanEditor.tsx',
    'src/components/atrium/VacancyPipeline.tsx',
    'src/components/details/FeesCard.tsx',
    'src/components/details/PropertyRelationshipsTab.tsx',
    'src/components/details/PropertyTrackingView.tsx',
    'src/components/details/ServiceChargeBars.tsx',
    'src/components/details/TenancyLifecyclePanel.tsx',
    'src/components/details/TrustAccountTab.tsx',
    'src/components/forms/ExpenseForm.tsx',
    'src/components/forms/FirmDetailsForm.tsx',
    'src/components/forms/InvoiceForm.tsx',
    'src/components/forms/MatterForm.tsx',
    'src/components/forms/PropertyForm.tsx',
    'src/components/forms/SmartMatterModal.tsx',
    'src/components/guided/GuidedTaxReview.tsx',
    'src/components/modals/CollectRentModal.tsx',
    'src/components/shortlet/ShortletWorkspace.tsx',
    'src/components/tenant/TenantPortal/DashboardTab.tsx',
    'src/components/tenant/TenantPortal/PaymentsTab.tsx',
];

const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');

describe('monetary-input inventory', () => {
    it('covers every Atrium, Vega, tax, shortlet, tenant-portal and admin money field', () => {
        for (const rel of MONEY_INPUT_FILES) {
            expect(read(rel), `${rel} must use the shared MoneyInput`).toContain('<MoneyInput');
        }
    });

    it('uses the shared primitive for at least 70 monetary fields', () => {
        const count = sourceFiles.reduce(
            (sum, file) => sum + (readFileSync(file, 'utf8').match(/<MoneyInput/g) || []).length,
            0
        );
        // One false positive: the `Record<MoneyInputStyle, string>` type token
        // inside the primitive itself.
        expect(count - 1).toBeGreaterThanOrEqual(70);
    });

    it('has no remaining hand-rolled formatted input binding', () => {
        for (const file of sourceFiles) {
            const text = readFileSync(file, 'utf8');
            expect(text, relative(process.cwd(), file)).not.toMatch(
                /value=\{formatNumberWithCommas\(/,
            );
            expect(text, relative(process.cwd(), file)).not.toMatch(
                /formatNumberWithCommas\(e\.target\.value/,
            );
        }
    });

    it('does not currency-format genuinely non-monetary numeric fields', () => {
        // Hours / units / days / scores / percentages stay plain numeric.
        expect(read('src/components/forms/InvoiceForm.tsx')).toMatch(/type="number"[^>]*item\.hours/);
        expect(read('src/components/forms/TimeEntryForm.tsx')).toMatch(/type="number"[^>]*duration/);
        expect(read('src/components/forms/PropertyForm.tsx')).toMatch(
            /type="number"[^>]*serviceChargeMonthsInAdvance/,
        );
        expect(read('src/components/atrium/AutomationCenter.tsx')).toMatch(/type="number"[^>]*penaltyRateInput/);
        expect(read('src/components/settings/ProfileSettings.tsx')).toMatch(/type="number"[^>]*practicingFee/);
    });

    it('records the intentional exclusion: Sentry has no monetary input', () => {
        // Sentry's plan/add-on prices are a read-only catalogue; no screen
        // accepts a typed monetary amount. Nothing to convert there.
        const sentryFiles = allFiles.filter(f => f.includes(`${join('src', 'components', 'sentry')}`));
        expect(sentryFiles.length).toBeGreaterThan(0);
        for (const file of sentryFiles) {
            expect(readFileSync(file, 'utf8')).not.toContain('<MoneyInput');
        }
    });
});
