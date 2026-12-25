import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { helpArticleCount } from '../../src/components/HelpView';

/**
 * S2 — confirmed-defect round (doc 04 §12), 2026-12-18.
 *
 * Every item here was a VERIFIED defect in the Phase-1 discovery (doc 03),
 * not a proposal. The owner delegated the outstanding go/no-go decisions on
 * 2026-12-18 ("please decide for me"); the builder's decision was: ship the
 * defect fixes now, defer only what carries product-judgement risk (capacity
 * enforcement) or a schema (Phase 5).
 */
const root = resolvePath(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p: string) => readFileSync(resolvePath(root, p), 'utf8');
const exists = (p: string) => existsSync(resolvePath(root, p));

describe('S2 — event-type deletion deletes from the eventTypes table', () => {
    it('both category managers route event-type delete to its OWN handler', () => {
        for (const f of ['src/components/settings/CategoriesSettings.tsx', 'src/components/settings/TemplatesSettings.tsx']) {
            const src = read(f);
            expect(src).toContain('onDeleteEventType: (eventTypeId: string) => void;');
            // The event-type list no longer borrows the contact-category handler.
            expect(src).toMatch(/items=\{props\.eventTypes\}[\s\S]{0,260}onDelete=\{[^}]*onDeleteEventType\(id\)/);
        }
    });

    it('SettingsView wires the handler to the eventTypes table and passes it down', () => {
        const sv = read('src/components/settings/SettingsView.tsx');
        expect(sv).toContain("onDeleteEventType: (id: string) => deleteItem('eventTypes', id, 'Event type')");
        expect(sv.match(/onDeleteEventType=\{props\.onDeleteEventType\}/g)?.length).toBe(2);
        // The contact-category handler still targets contactCategories.
        expect(sv).toContain("deleteItem('contactCategories', id, 'Category')");
    });
});

describe('S2 — back-navigation restore whitelist covers every settings tab', () => {
    it('agentSystem, changelog and legalIntel now appear as a tabMapping main', () => {
        const sv = read('src/components/settings/SettingsView.tsx');
        expect(sv).toContain("'agent-system': { main: 'agentSystem' }");
        expect(sv).toContain("'changelog': { main: 'changelog' }");
        expect(sv).toContain("'legal-intelligence': { main: 'legalIntel' }");
    });

    it('every SettingsTab declared in the manifest is a valid restore target', () => {
        // Extract the SettingsTab union from panelManifest and the `main`
        // values from SettingsView's tabMapping — the whitelist
        // (isValidSettingsTab) is derived from those values, so a tab with
        // no entry could never be restored by Back.
        const manifest = read('src/components/settings/panelManifest.ts');
        const union = manifest.slice(manifest.indexOf('export type SettingsTab'), manifest.indexOf('};', manifest.indexOf('export type SettingsTab')));
        const tabs = [...union.matchAll(/\| '([a-zA-Z]+)'/g)].map(m => m[1]);
        expect(tabs.length).toBeGreaterThanOrEqual(18);
        const sv = read('src/components/settings/SettingsView.tsx');
        const mappingBlock = sv.slice(sv.indexOf('const tabMapping'), sv.indexOf('};', sv.indexOf('const tabMapping')));
        const mains = new Set([...mappingBlock.matchAll(/main: '([a-zA-Z]+)'/g)].map(m => m[1]));
        for (const tab of tabs) expect(mains.has(tab), `SettingsTab '${tab}' has no tabMapping main`).toBe(true);
    });
});

describe('S2 — personal preference settings are reachable by every staff member', () => {
    it('Notifications and Preferences are no longer gated behind canManageConfig', () => {
        const sv = read('src/components/settings/SettingsView.tsx');
        expect(sv).toContain("{ id: 'notifications', label: 'Notifications', visible: true,");
        expect(sv).toContain("{ id: 'display', label: 'Preferences', visible: true,");
    });

    it('the firm-wide email engine inside Notifications stays admin/solo-only', () => {
        const ns = read('src/components/settings/NotificationSettings.tsx');
        expect(ns).toContain("const { canManageFirmDetails: canManageFirmEmail } = usePermissions();");
        const open = ns.indexOf('{canManageFirmEmail && (');
        const block = ns.indexOf('<div id="email-notification-types"');
        const close = ns.indexOf('      )}', block);
        expect(open).toBeGreaterThan(-1);
        expect(open).toBeLessThan(block);
        expect(close).toBeGreaterThan(block);
        // Personal cards sit BEFORE the gated block and stay ungated.
        expect(ns.indexOf('<ReminderChannelsCard />')).toBeLessThan(open);
    });
});

describe('S2 — the Help card count is derived, never hardcoded', () => {
    it('no hardcoded guide number is rendered in Settings copy', () => {
        // Comments may mention the old figure; the RENDERED copy must not
        // carry a literal count.
        expect(read('src/components/settings/SettingsView.tsx')).not.toMatch(/\d+ guides: getting started/);
    });

    it('helpArticleCount follows the product boundary exactly like the Help index', () => {
        // 25 articles total; legalOnly and propertyOnly never cross products.
        // The cross-product comparison article and the internal delivery-testing
        // article were removed from the customer-facing catalogue (2026-12-22).
        expect(helpArticleCount({ hasLegalFeatures: true, hasPropertyFeatures: true })).toBe(25);
        expect(helpArticleCount({ hasLegalFeatures: true, hasPropertyFeatures: false })).toBe(19);
        expect(helpArticleCount({ hasLegalFeatures: false, hasPropertyFeatures: true })).toBe(17);
    });

    it('Settings loads the count lazily (HelpView never bundles into Settings)', () => {
        const sv = read('src/components/settings/SettingsView.tsx');
        expect(sv).toContain("import('../HelpView')");
        expect(sv).toContain('m.helpArticleCount({ hasLegalFeatures, hasPropertyFeatures })');
        // No static import of the full HelpView.
        expect(sv).not.toMatch(/^import\s+HelpView\s+from/m);
    });
});

describe('S2 — verified dead code removed (doc 03 §17: zero importers)', () => {
    it('the six orphan components, the dead settings-mode hook and the dead LinkAutocomplete are gone', () => {
        for (const f of [
            'src/components/animations/PageWrapper.tsx',
            'src/components/auth/AuthLayout.tsx',
            'src/components/details/EnterpriseWidgets.tsx',
            'src/components/documents/tiptap/extensions/LegalContext.tsx',
            'src/components/modals/GoogleDrivePickerModal.tsx',
            'src/components/research/StrategyStudioPanel.tsx',
            'src/hooks/useSettingsMode.ts',
            'src/components/LinkAutocomplete.tsx',
        ]) {
            expect(exists(f), `${f} should be deleted`).toBe(false);
        }
    });
});

describe('D10 — the Help article stops promising a "Mentioned In" panel that does not exist', () => {
    it('describes the one-way [[ ]] mention honestly and the retired Notes view by its new home', () => {
        const help = read('src/components/HelpView.tsx');
        expect(help).not.toContain('panel appears on that entity');
        expect(help).not.toContain('Where to find the "Mentioned In" panel');
        expect(help).toContain('There is no reverse <strong>"Mentioned In"</strong> list on the entity\'s page yet');
        // The legacy standalone Notes view was retired into Practice Notes (D4).
        expect(help).not.toContain('<strong>Notes view</strong> — standalone notes organized into notebooks');
        expect(help).toContain('<strong>Practice Notes</strong> — notebooks and pages in your firm library');
        expect(help).toContain('title="Notes & [[ ]] Mentions"');
    });
});
