/**
 * Workflow Intelligence & Orchestration — lead conversion tests
 * (convex/leadConversion.ts, 2026-12-17).
 *
 * THE GAP THIS CLOSES (audit C §4): converting a lead was client-side copy
 * work that DELETED the lead; `leads.convertedMatterId` had zero writers;
 * a duplicate contact with the same email could be created; the conversion
 * fired no events.
 *
 * These tests pin the atomic-conversion contract (source-scanned so
 * regression fails CI):
 *   - the lead is CONVERTED, never deleted (convertedMatterId + status)
 *   - existing-client reuse by normalized email (no duplicate identities)
 *   - shared matter fences (stage validation, lenient parties normalization)
 *   - both lifecycle events emitted (lead_converted + matter_created)
 *   - the client hook calls the server mutation and no longer deletes.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolve(here, '../../convex/leadConversion.ts'))
    ? resolve(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');

describe('convertLeadToMatter — the atomic server contract', () => {
    const mod = read('convex/leadConversion.ts');
    const hook = read('src/hooks/useMatters.ts');

    it('marks the lead Converted and stamps convertedMatterId — the audit chain exists', () => {
        expect(mod).toContain('convertedMatterId: matterCustomId');
        expect(mod).toContain('status: "Converted"');
        expect(mod).not.toContain('ctx.db.delete'); // NEVER deletes the lead
    });

    it('refuses double conversion', () => {
        expect(mod).toContain('has already been converted');
    });

    it('reuses the existing client identity by normalized email (no duplicates)', () => {
        expect(mod).toContain('normalizeEmail(c.email) === leadEmail');
        expect(mod).toContain('contactCreated = true'); // only when none found
        // Tombstoned (merged/archived) contacts are not identities.
        expect(mod).toContain('mergedIntoId');
    });

    it('honours the shared matter fences (stage validation + lenient parties)', () => {
        expect(mod).toContain('validateMatterStage');
        expect(mod).toContain('normalizeLitigationPartiesLenient');
        expect(mod).toContain('status: "Active"');
    });

    it('emits BOTH lifecycle events through the backbone', () => {
        expect(mod).toContain('type: "matter_created"');
        expect(mod).toContain('type: "lead_converted"');
        expect(mod).toContain('dispatchWorkflowEvent');
    });

    it('records the conversion in firmActivity with provenance', () => {
        expect(mod).toContain('insertFirmActivity');
        expect(mod).toContain('lead conversion');
        expect(mod).toContain('appendStageHistory');
    });

    it('is session-authenticated and firm-scoped', () => {
        expect(mod).toContain('requireFirmUser');
        expect(mod).toContain('String(direct.firmId || "") === firmId');
    });

    it('the client hook calls the server mutation and no longer deletes the lead', () => {
        expect(hook).toContain('convertLeadMutation({');
        expect(hook).toContain('api.leadConversion.convertLeadToMatter');
        expect(hook).not.toContain("actions.deleteItem('leads', lead.id, 'Converted Lead')");
        expect(hook).not.toContain('await onAddMatter({\n                ...matterData,\n                clientId: contact.id');
    });

    it('generates identity with crypto.randomUUID (never a Math.random call)', () => {
        expect(mod).toContain('crypto.randomUUID()');
        expect(mod).not.toMatch(/Math\.random\(\)/);
    });
});
