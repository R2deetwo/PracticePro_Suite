import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * SETTINGS REDESIGN (Unified Builder Pass, 2026-12-15) — the honest
 * Simple/Advanced contract (settings redesign brief §7.1/7.2, Chunk 4):
 *
 *   • panelManifest.ts is the ONE source of the SettingsTab union and the
 *     advanced-block map (Record<SettingsTab, string[]>).
 *   • AdvancedModeHint renders ONLY on panels whose manifest entry is
 *     non-empty (the P2 fix — it used to render on every panel, including
 *     the ones with zero advanced content).
 *   • HONESTY RULE: only panels whose blocks are actually wired to the
 *     mode may declare ids — profile (AdvancedDisclosure), agents (the
 *     `advanced` prop) and data (Danger Zone disclosure) today.
 *   • The reference-prose extraction: PortalAccessSettings' SecurityNotice
 *     and ServiceRequestTypesConfig's explainer are replaced by one-line
 *     notes + HelpLinkRow deep-links into the Help Center.
 */
const read = (...p: string[]) => readFileSync(resolvePath(dirname(fileURLToPath(import.meta.url)), '..', '..', ...p), 'utf8');

describe('Settings redesign — honest Simple/Advanced manifest (Chunk 4)', () => {
    const manifest = read('src/components/settings/panelManifest.ts');
    const settingsView = read('src/components/settings/SettingsView.tsx');

    it('panelManifest declares the advanced-block map for every SettingsTab', () => {
        expect(manifest).toContain('export type SettingsTab');
        expect(manifest).toContain('export const PANEL_ADVANCED_MAP: Record<SettingsTab, string[]>');
        // Every one of the 17 panels has an entry (empty array = no advanced content).
        for (const tab of ['profile', 'firm', 'subscription', 'security', 'templates', 'agents', 'help', 'data', 'changelog', 'legalIntel', 'recovery', 'communications', 'notifications', 'portal', 'securityAccess', 'categories', 'display']) {
            expect(manifest).toMatch(new RegExp(`^\\s+${tab}: \\[`, 'm'));
        }
    });

    it('honesty rule: only mode-wired panels declare ids (profile, agents, data, notifications)', () => {
        expect(manifest).toContain("profile: ['professional-standards', 'in-app-guidance']");
        expect(manifest).toContain("agents: ['api-config', 'brain-index', 'legal-knowledge-index', 'agent-config']");
        expect(manifest).toContain("data: ['danger-zone']");
        // PASS 2 §2: the firm-wide email engine is now Advanced surface.
        expect(manifest).toContain("notifications: ['email-notification-types']");
        // The flagship panels with NO mode-dependent content declare empty arrays —
        // no more over-promising hints on Portal / Security & Access / Templates.
        expect(manifest).toMatch(/portal: \[\]/);
        expect(manifest).toMatch(/securityAccess: \[\]/);
        expect(manifest).toMatch(/templates: \[\]/);
    });

    it('SettingsView renders the hint ONLY when the active panel has advanced blocks', () => {
        expect(settingsView).toContain('panelHasAdvanced(activeTab)');
        // PASS 2 §2: panels that already expose their advanced blocks via an
        // in-page "Advanced options" disclosure (profile, data, notifications)
        // skip the footer hint — one affordance, never a duplicate bottom
        // banner. Panels that hide advanced content (agents) keep the hint.
        expect(settingsView).toMatch(/\{!isAdvanced && panelHasAdvanced\(activeTab\) && !PANEL_INLINE_DISCLOSURE\.has\(activeTab\) && \(/);
        expect(settingsView).toContain("from './panelManifest'");
    });

    it('profile + data blocks are actually wired (AdvancedDisclosure adoption)', () => {
        expect(read('src/components/settings/ProfileSettings.tsx')).toContain('<AdvancedDisclosure>');
        expect(read('src/components/settings/DataManagementSettings.tsx')).toContain('<AdvancedDisclosure');
        expect(read('src/components/settings/AdvancedDisclosure.tsx')).toContain("label = 'Advanced options'");
    });
});

describe('Settings redesign — Help extraction (Chunk 4, brief P3)', () => {
    it('PortalAccessSettings: the SecurityNotice prose block is replaced by a one-line HelpLinkRow', () => {
        const portal = read('src/components/settings/PortalAccessSettings.tsx');
        expect(portal).not.toContain('const SecurityNotice');
        expect(portal).toContain('<HelpLinkRow');
        expect(portal).toContain('Invitation links expire after 30 days; ongoing access is unaffected');
        expect(portal).toContain("navigateTo('help', null, { activeSection: 'portals' })");
    });

    it('ServiceRequestTypesConfig: the explainer paragraph is a one-line note + Help deep-link', () => {
        const srt = read('src/components/settings/ServiceRequestTypesConfig.tsx');
        expect(srt).toContain('<HelpLinkRow');
        expect(srt).toContain("navigateTo('help', null, { activeSection: 'portals' })");
        expect(srt).not.toContain('Choose what {portalLabel.toLowerCase()}s can pick from');
    });
});

describe('Settings redesign — reusable primitives + slim form factor (Chunk 5)', () => {
    it('the ui/ kit exists and is exported from the one import path', () => {
        const index = read('src/components/ui/index.ts');
        for (const prim of ['SettingsSectionCard', 'SettingRow', 'ToggleSwitch', 'DisclosureGroup', 'HelpLinkRow', 'DangerZoneCard', 'FilterChipBar']) {
            expect(index).toContain(`export { ${prim} }`);
            // each primitive file exists
            expect(read('src/components/ui', `${prim}.tsx`).length).toBeGreaterThan(0);
        }
    });

    it('SettingRow keeps the ≥44px mobile touch target and below-sm label stacking', () => {
        const row = read('src/components/ui/SettingRow.tsx');
        expect(row).toContain('min-h-[44px]');
        expect(row).toContain('flex-col');
        expect(row).toContain('sm:flex-row');
    });

    it('PortalAccessSettings: tinted rounded-2xl wrappers retired; header chips + SettingRows adopted', () => {
        const portal = read('src/components/settings/PortalAccessSettings.tsx');
        // No more big tinted background panels (color returns as chips).
        expect(portal).not.toContain('bg-violet-50/30');
        expect(portal).not.toContain('bg-sky-50/30');
        expect(portal).not.toContain('bg-emerald-50/30 dark:bg-emerald-900/5');
        // The workhorse row + standardized switch drive the toggles.
        expect(portal).toContain('<SettingRow');
        expect(portal).toContain('<ToggleSwitch');
        // The invite filter tabs extract to the FilterChipBar primitive.
        expect(portal).toContain('<FilterChipBar');
        // Active portal users collapse into a DisclosureGroup.
        expect(portal).toContain('<DisclosureGroup');
        // Slim paddings (p-4 mobile / p-5 desktop); the old space-y-8 long
        // scroll is gone from the layout (className usage, not comments).
        expect(portal).not.toMatch(/className="[^"]*space-y-8/);
    });

    it('Security & Access: Settings keeps the controls; the customer reference lives in Help', () => {
        // Owner brief 2026-12-15 (second pass): SecurityAccessView carries
        // ONLY the four actionable DisclosureGroups. The Help article now
        // documents the user-visible visitor-access workflow — the private
        // backend architecture (Code Generation / Verification internals,
        // Data Isolation, Product Shipping) was removed from customer docs
        // in the 2026-12-22 documentation isolation round.
        const sav = read('src/components/SecurityAccessView.tsx');
        expect(sav).toContain('DisclosureGroup');
        expect(sav).not.toContain('<Accordion');
        const help = read('src/components/HelpView.tsx');
        expect(help).toContain('How visitor passes work');
        expect(help).toContain('Turning visitor access on');
        expect(help).not.toContain('Code Generation (Production-Ready)');
        expect(help).not.toContain('Code Verification (Production-Ready)');
        expect(help).not.toContain('Data Isolation (Always Active)');
    });
});

describe('Unified Builder Pass — PWA direct-to-auth routing (Chunks 1-2)', () => {
    it('the workspace manifests carry ?shell= surface markers on start_url', () => {
        const readJson = (p: string) => JSON.parse(read(p));
        expect(readJson('public/brand/atrium/manifest.webmanifest').start_url).toBe('/atrium?shell=atrium');
        expect(readJson('public/brand/vega/manifest.webmanifest').start_url).toBe('/vega?shell=vega');
        expect(readJson('public/brand/komplete/manifest.webmanifest').start_url).toBe('/?shell=komplete');
        // 2026-12-15 (owner direction, logo-swap loop fix): the workspace
        // product manifests moved from the shared id "/" to DISTINCT ids
        // (/atrium, /vega, /komplete). With every product manifest on id "/",
        // Chrome read the root↔variant manifest flips as identity UPDATES of
        // the one installed app and replayed the "Review logo and name
        // updates" dialog on every deploy. Distinct ids = separate installs;
        // see pwaInstall.test.ts for the full pin set.
        expect(readJson('public/brand/atrium/manifest.webmanifest').id).toBe('/atrium');
    });

    it('App.tsx routes the standalone shell to the auth landing (never marketing)', () => {
        const app = read('src/components/App.tsx');
        expect(app).toContain('PwaAuthLanding');
        expect(app).toMatch(/isNativePlatform\(\) && isStandaloneDisplay\(\)/);
    });

    it('signing out in the PWA stays on the surface login (never the marketing page)', () => {
        const auth = read('src/contexts/AuthContext.tsx');
        expect(auth).toContain('isStandaloneDisplay');
        expect(auth).toContain('signedout=1');
    });

    it('portal + sentry auth screens open main-site links in the external browser inside app shells', () => {
        expect(read('src/components/portal/TenantPortalLogin.tsx')).toContain('openMainSiteExternal');
        expect(read('src/components/portal/ClientPortalLogin.tsx')).toContain('openMainSiteExternal');
        // SENTRY PRODUCT BOUNDARY (2026-12-26): the portal's signed-out
        // destination is the product's OWN admin console — no external
        // handoff, never another product's shell.
        const portal = read('src/components/sentry/SentryPortal.tsx');
        expect(portal).not.toContain('openMainSiteExternal');
        expect(portal).toContain('href="/sentry/admin"');
        const pwa = read('src/utils/pwaInstall.ts');
        expect(pwa).toContain('noopener,noreferrer');
    });
});

describe('Unified Builder Pass — Global Search safe-area (Chunk 3)', () => {
    it('the overlay carries the safe-area utility with the 16px floor', () => {
        const search = read('src/components/FullScreenSearch.tsx');
        expect(search).toContain('pt-safe-overlay');
        const css = read('src/index.css');
        // The floor flows through the pipeline vars (never raw env() outside index.css).
        expect(css).toContain('.pt-safe-overlay');
        expect(css).toMatch(/\.pt-safe-overlay\s*{\s*padding-top: max\(var\(--safe-top\), 16px\);/);
    });

    it('the audited mobile overlays respect the insets (settings drawer, bottom sheets)', () => {
        const sv = read('src/components/settings/SettingsView.tsx');
        expect(sv).toContain('py-4 pt-safe'); // drawer header clears the status bar
        expect(sv).toContain('custom-scrollbar pb-safe'); // drawer list clears the home indicator
        expect(read('src/components/portal/ServiceTypePicker.tsx')).toContain('pb-safe');
        expect(read('src/components/quickcapture/VoxUpsellModal.tsx')).toContain('pb-safe');
    });
});
