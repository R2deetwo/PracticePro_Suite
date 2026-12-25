// @vitest-environment node
/**
 * Agents & Knowledge simplification (owner brief 2026-12-20) — contract pins.
 *
 * The brief asked for an audit-led UX refinement, not a rebuild, and drew a
 * hard line between three different things that must never collapse into one
 * green "active" indicator:
 *   1. a skill being REGISTERED,
 *   2. a skill actually being INVOKED,
 *   3. a skill producing a VERIFIED USEFUL RESULT.
 *
 * These tests pin the shipped contract:
 *  - the panel has four sections with Advanced controls collapsed by default;
 *  - skill evidence separates registration, firm enablement, recorded use and
 *    measured quality, and reports "No use recorded" / "Not evaluated" rather
 *    than inventing numbers;
 *  - the two low-friction knowledge capture actions reuse the existing
 *    approval-controlled workflow;
 *  - `getSkillUsage` is a read model over records that already exist, splits
 *    completed from failed runs, and never reports a quality score when no
 *    evaluation exists.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', '..');
const read = (...p: string[]) => readFileSync(join(root, ...p), 'utf8');

const panel = read('src/components/settings/AgentSystemPanel.tsx');
const directory = read('convex/skillDirectory.ts');

describe('Agents & Knowledge — four understandable sections', () => {
    it('overview explains what PracticePro handles automatically and is the default view', () => {
        expect(panel).toContain('What PracticePro handles automatically');
        expect(panel).toContain('Identifies the work.');
        expect(panel).toContain('Selects capabilities.');
        expect(panel).toContain('Retrieves authorised knowledge.');
        expect(panel).toContain('Keeps the record.');
        // summary indicators come from real backend data, no placeholders
        expect(panel).toContain('Capabilities available');
        expect(panel).toContain('Recent activity');
        expect(panel).toContain('Knowledge sources');
        expect(panel).toContain('Items needing attention');
    });

    it('skills are grouped by practical outcomes', () => {
        for (const label of [
            'Research & Authorities',
            'Drafting & Document Production',
            'Litigation & Procedure',
            'Document Analysis',
            'Property & Estate Operations',
            'Matter & Practice Operations',
        ]) {
            expect(panel).toContain(label);
        }
    });

    it('knowledge distinguishes three channels and states indexing is not approval', () => {
        expect(panel).toContain('Working knowledge');
        expect(panel).toContain('Firm &amp; estate knowledge');
        expect(panel).toContain('Authoritative legal knowledge');
        expect(panel).toContain('Automatic indexing is not approval.');
    });

    it('advanced controls are collapsed by default and outcome-labelled', () => {
        expect(panel).toContain('Advanced controls');
        for (const accordion of [
            'What this handles',
            'How capabilities are selected',
            'Knowledge sources and indexing',
            'AI providers and engines',
            'Registry and permissions',
            'Quality checks and evaluations',
            'System diagnostics',
        ]) {
            expect(panel).toContain(accordion);
        }
        // Native <details> accordions; no caller opens one by default (the only
        // mentions of defaultOpen are the helper's own default, prop type and
        // its open prop).
        expect(panel).toContain('<details');
        expect(panel).not.toMatch(/<details[^>]*\sopen[\s>]/);
        expect(panel.match(/defaultOpen/g)?.length).toBe(3);
        expect(panel).toMatch(/defaultOpen = false/);
    });
});

describe('Agents & Knowledge — registration, invocation and quality stay separate', () => {
    it('each skill row shows the four distinct indicators', () => {
        expect(panel).toContain('Registered');
        expect(panel).toContain('Enabled');
        expect(panel).toContain('Disabled');
        expect(panel).toContain('No use recorded');
        expect(panel).toContain('Not evaluated');
        expect(panel).toContain('View activity');
    });

    it('quality chips appear only when a real evaluation exists', () => {
        expect(panel).toContain("evaluated ? (");
        expect(panel).toContain("usage.evaluation.count");
        expect(panel).toContain('Not evaluated — no QC or evaluation results recorded');
    });

    it('failed runs are reported separately from completed runs', () => {
        expect(panel).toContain('completed · ');
        expect(panel).toContain('failed)');
    });

    it('no invented accuracy percentages anywhere in the panel', () => {
        expect(panel).not.toMatch(/% accurate/i);
        expect(panel).not.toMatch(/accuracy:\s*\d/);
        expect(panel).not.toMatch(/100%\s*(accurate|success)/i);
    });

    it('the panel reads the real usage read model', () => {
        expect(panel).toContain('api.skillDirectory.getSkillUsage');
        expect(panel).toContain('windowDays: 30');
    });
});

describe('Agents & Knowledge — capture actions reuse the existing workflow', () => {
    it('offers Save to Firm Knowledge and Save to Estate Knowledge', () => {
        expect(panel).toContain('Save to Firm Knowledge');
        expect(panel).toContain('Save to Estate Knowledge');
    });

    it('capture goes through createKnowledgeItem with the existing authority field', () => {
        expect(panel).toContain('api.knowledgeSystem.createKnowledgeItem');
        expect(panel).toContain('authority: itemAuthority');
        expect(panel).toContain("sourceType: 'manual'");
    });

    it('automatic promotion never happens: non-admin saves stay drafts', () => {
        expect(panel).toContain('isAdmin ? itemApproveNow : undefined');
        expect(panel).toContain('Non-admin saves create a draft for admin approval.');
    });

    it('no parallel knowledge store or agent registry was introduced', () => {
        const schema = read('convex/schema.ts');
        expect(schema).not.toMatch(/defineTable\(\{\s*firmId[^}]*skillUsage/);
        // the existing tables remain the only stores
        expect(schema).toContain('knowledgeItems');
        expect(schema).toContain('knowledgeFolders');
        expect(schema).toContain('skills');
        expect(schema).toContain('agentDirectory');
    });
});

describe('getSkillUsage — a read model over existing records', () => {
    it('derives usage from chat-turn metadata and execution skill versions', () => {
        expect(directory).toContain('export const getSkillUsage');
        expect(directory).toContain('metadata?.skills');
        expect(directory).toContain('skillVersions');
        expect(directory).toContain('agentEvaluations');
    });

    it('splits completed from failed and reports no score without evaluations', () => {
        expect(directory).toContain('execution.status === "completed"');
        expect(directory).toContain('execution.status === "failed"');
        expect(directory).toContain('a.evaluations ? Math.round(a.scoreTotal / a.evaluations) : null');
    });

    it('writes nothing — the read model is additive', () => {
        const start = directory.indexOf('export const getSkillUsage');
        const body = directory.slice(start, directory.indexOf('export const getSkillCatalogue', start));
        expect(body).not.toMatch(/ctx\.db\.(insert|patch|delete)/);
        expect(body).not.toContain('useMutation');
    });

    it('bounds the scan window', () => {
        expect(directory).toContain('Math.min(365, Math.max(1, Math.round(args.windowDays ?? 30)))');
    });
});

describe('documentation reflects the shipped behaviour', () => {
    it('the white-paper records the simplified experience and its limitations', () => {
        const doc = read('AGENT_KNOWLEDGE_SYSTEM.md');
        expect(doc).toContain('Phase 8 — Simplified Agents & Knowledge experience');
        expect(doc).toContain('automatic indexing is\n   not approval');
        expect(doc).toContain('Remaining limitations (not hidden)');
        expect(doc).not.toMatch(/advertise.*(accuracy|automatic ingestion)/i);
    });

    it('settings help describes automatic selection, not manual configuration', () => {
        const help = read('src/components/HelpView.tsx');
        expect(help).toContain('Capabilities are selected automatically for the work at hand');
        const settings = read('src/components/settings/SettingsView.tsx');
        expect(settings).toContain('Capabilities, knowledge sources & quality');
    });
});
