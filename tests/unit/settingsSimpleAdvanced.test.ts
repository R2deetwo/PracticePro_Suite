import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The Settings Simple/Advanced mode (owner spec 2026-12-13) — the static
 * contract for the chunk:
 *   • the toggle lives in the Settings header, reachable from every tab;
 *   • SIMPLE (default) hides the granular AI surface (provider switch,
 *     base URL + model ladders, Brain/Legal-corpus/agents registry) and
 *     keeps the personal API key + firm fallback key;
 *   • ADVANCED reveals the full surface;
 *   • the mode persists per user in localStorage.
 *
 * The full interactive proof is the Playwright suite
 * (scripts/showcase-verify.cjs — toggle renders at 1440/390, defaults
 * Simple, persists). This unit test pins the SOURCE contract so a refactor
 * cannot silently regress the gating.
 */
const read = (...p: string[]) => readFileSync(resolvePath(dirname(fileURLToPath(import.meta.url)), '..', '..', ...p), 'utf8');

describe('Settings Simple/Advanced mode (2026-12-13 spec)', () => {
    const settingsView = read('src/components/settings/SettingsView.tsx');
    const agentSettings = read('src/components/settings/AgentSettings.tsx');
    const toggle = read('src/components/settings/SettingsModeToggle.tsx');
    // S2 / D12 (2026-12-18): the per-user contract now lives in the LIVE
    // context. The documented-but-dead duplicate hook
    // (src/hooks/useSettingsMode.ts — zero importers, a second store that
    // never ran) was removed instead of being kept as parallel truth.
    const modeContext = read('src/contexts/SettingsModeContext.tsx');

    it('the toggle renders in the Settings header (reachable from every tab)', () => {
        expect(settingsView).toContain('SettingsModeToggle');
        // In the <header>, not buried in one tab's body
        const headerStart = settingsView.indexOf('<header');
        const headerEnd = settingsView.indexOf('</header>');
        const headerBlock = settingsView.slice(headerStart, headerEnd);
        expect(headerBlock).toContain('SettingsModeToggle');
    });

    it('default is Simple — no stored mode reads as simple', () => {
        expect(modeContext).toContain("if (raw === 'advanced' || raw === 'simple') return raw;");
        expect(modeContext).toContain("return 'simple';");
    });

    it('D12 (S2, 2026-12-18): the mode is stored PER USER in the live context', () => {
        // The store used to be one device-global key shared by every account
        // on the device; it is now keyed by the signed-in user and seeded
        // once from the legacy key so existing choices carry over.
        expect(modeContext).toContain('`${LEGACY_STORAGE_KEY}_${userId}`');
        expect(modeContext).toContain("const LEGACY_STORAGE_KEY = 'practicepro_settings_mode';");
        expect(modeContext).toContain('const { currentUser } = useAuth();');
        expect(modeContext).toContain('localStorage.setItem(storageKeyFor(userId) ?? LEGACY_STORAGE_KEY, next)');
        // The dead duplicate store is gone.
        expect(existsSync(resolvePath(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src/hooks/useSettingsMode.ts'))).toBe(false);
    });

    it('Simple hides the granular AI surface; Advanced reveals it (AgentSettings gates on the advanced prop)', () => {
        expect(agentSettings).toContain('advanced?: boolean');
        expect(agentSettings).toContain('{advanced && (');
        // The three advanced-only cards: Brain, Legal corpus, Agents registry
        for (const card of ['Brain — Memory Index', 'Legal Knowledge — Rules & Forms Index', 'Active AI Agents']) {
            expect(agentSettings).toContain(card);
        }
        // The advanced block wraps those cards
        const advBlock = agentSettings.slice(agentSettings.indexOf('{advanced && ('));
        expect(advBlock.indexOf('Brain — Memory Index')).toBeGreaterThan(-1);
        expect(advBlock.indexOf('Active AI Agents')).toBeGreaterThan(-1);
        // The Simple-mode hint replaces the provider switch
        expect(agentSettings).toContain('Advanced mode');
        expect(agentSettings).toContain('Google Gemini</b> (default)');
        // The provider switch + base URL/models ladder are advanced-gated
        expect(agentSettings).toContain("{advanced && firmDetails.aiSettings?.aiProvider === 'openai-compatible' && (");
    });

    it('the personal API key card stays in Simple (not advanced-gated)', () => {
        // The API Key Configuration card renders before the admin block and
        // is not wrapped in any advanced conditional
        const apiKeyIdx = agentSettings.indexOf('SettingsCard title="API Key Configuration"');
        const advancedIdx = agentSettings.indexOf('{advanced &&');
        expect(apiKeyIdx).toBeGreaterThan(-1);
        expect(apiKeyIdx).toBeLessThan(advancedIdx);
    });

    it('the toggle is built on the ui/Button primitive (ADR-0004 ratchet)', () => {
        expect(toggle).toContain("import { Button } from '../ui'");
        expect(toggle).not.toMatch(/<button[\s>]/);
        expect(toggle).toContain('role="radiogroup"');
    });

    it('AgentSettings receives the mode from SettingsView (wired, not dead props)', () => {
        expect(settingsView).toContain('advanced={isAdvanced}');
        expect(settingsView).toContain('useSettingsMode()');
    });
});
