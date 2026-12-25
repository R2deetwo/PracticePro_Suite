/**
 * agentsHonesty.test.ts — the "Active AI Agents" honesty contract
 * (owner brief 2026-12-15).
 *
 * Audit findings this file pins:
 *   • NO agent supports per-agent enable/disable — the agents in
 *     src/agents/ are plain modules invoked inline by features (ALDIA on
 *     upload, Research in the legal-only Research Studio, PII Shield auto,
 *     Brain on search, chat on demand). Convex's ai.ts configures only the
 *     provider + keys. The only real switches are the firm-wide AI toggle
 *     (enableAllAiFeatures), the provider choice and the API keys.
 *   • Therefore the Settings card is informational rows with trigger
 *     badges — never fake/unclickable switches.
 *   • Product accuracy: the Research agent row lists only on Vega/ARIA's
 *     side is wrong — Research Studio is legal-only
 *     (App.tsx: requiredProduct="legal" on the research route), so the
 *     Atrium list must NOT carry a Research row.
 *   • The dead `enabledAgents` shape was removed from AiSettings (nothing
 *     ever read or wrote it; its agent names did not exist in the
 *     pipeline) so no future UI wires a phantom.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const repoRoot = existsSync(join('convex', 'visitorManagement.ts')) ? process.cwd() : join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(repoRoot, p), 'utf-8');

describe('Active AI Agents — UI matches reality', () => {
    const src = read('src/components/settings/AgentSettings.tsx');
    const card = src.slice(src.indexOf('title="Active AI Agents"'), src.indexOf('Only Administrators can configure firm-wide agents'));

    it('states the truth: agents run automatically, no per-agent configuration', () => {
        expect(card).toContain('run automatically');
        expect(card).toContain('no per-agent configuration');
    });

    it('carries NO toggle affordances — informational rows only', () => {
        expect(card).not.toContain('<ToggleSwitch');
        expect(card).not.toContain('type="checkbox"');
        expect(card).not.toContain('checked=');
        // The compact AgentRow pattern (icon + name + desc + trigger badge).
        expect(card).toContain('AgentRow');
        expect(card).toContain('trigger');
    });

    it('the Atrium list drops the legal-only Research row; the Vega list keeps it', () => {
        // Research Studio is legal-only: App.tsx guards the route.
        expect(read('src/components/App.tsx')).toContain('case \'research\': return <ViewWrapper><FeatureGuard requiredProduct="legal"');
        const listStart = src.indexOf('const agentList = isProperty ? [');
        const splitAt = src.indexOf('] : [', listStart);
        const propertyList = src.slice(listStart, splitAt);
        const legalList = src.slice(splitAt, src.indexOf('return (', splitAt));
        // Atrium (property): no Research (legal-only surface).
        expect(propertyList).not.toContain("name: 'Research'");
        expect(propertyList).toContain("name: 'ARIA Chat'");
        // Vega (legal): keeps Research + RPC Review + Tax Compliance.
        expect(legalList).toContain("name: 'Research'");
        expect(legalList).toContain("name: 'RPC Review'");
        expect(legalList).toContain("name: 'Tax Compliance'");
    });
});

describe('Active AI Agents — no phantom per-agent config anywhere', () => {
    it('the dead enabledAgents shape is gone from AiSettings', () => {
        const types = read('src/types.ts');
        expect(types).not.toContain('enabledAgents');
        expect(types).not.toContain('jurisdictionScout');
        expect(types).not.toContain('rpcGuardian');
        // The honesty note explains why.
        expect(types).toContain('NO per-agent');
    });

    it('no per-agent enable/disable exists in the Convex AI settings surface', () => {
        const ai = read('convex/ai.ts');
        expect(ai).not.toContain('enabledAgents');
        expect(ai).not.toContain('agentEnabled');
    });
});
