/**
 * PHASE B / D (document production quality, 2026-12-30) — pins for typed
 * document routing and quality-controlled status.
 *
 * Two defects these tests exist to prevent:
 *   1. The packet pre-drafting call supplied NO `documentType`, so the AST
 *      blueprint path depended on inferring a type from a long packet
 *      instruction whose head is "You are drafting ONE document from an
 *      approved document packet" — no alias ever matched, so every packet
 *      document fell through to free-prose generation.
 *   2. The packet path checked only for a general pipeline failure and then
 *      recorded the document as "ready", never reading `evaluation` or
 *      `requiresRevision`. A draft with CRITICAL findings was presented like a
 *      clean one.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolvePacketDocumentType, normalizePacketArgs } from '../../src/utils/documentPacket';
import { deriveProductionStatus, ledgerStatusFor } from '../../src/legal/drafting/documentProductionStatus';
import { DOCUMENT_TYPES } from '../../src/legal/drafting/documentTypes';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

describe('PHASE B — the packet document carries a real document type', () => {
    it('a Notice to Quit resolves to notice_to_quit from its own name', () => {
        expect(resolvePacketDocumentType({ name: 'Notice to Quit' })).toBe('notice_to_quit');
    });

    it('the other acceptance types resolve too', () => {
        expect(resolvePacketDocumentType({ name: 'Demand letter' })).toBe('formal_demand_letter');
        expect(resolvePacketDocumentType({ name: 'Written address' })).toBe('written_address');
        expect(resolvePacketDocumentType({ name: 'Tenancy agreement' })).toBe('tenancy_or_lease_agreement');
    });

    it('an affidavit resolves to an affidavit type from the taxonomy', () => {
        const resolved = resolvePacketDocumentType({ name: 'Supporting affidavit' });
        expect(resolved).toBeTruthy();
        expect(String(resolved)).toContain('affidavit');
    });

    it('an explicit planner-supplied type wins — but only when it is a real taxonomy type', () => {
        expect(resolvePacketDocumentType({ name: 'Anything', documentType: 'notice_to_quit' })).toBe('notice_to_quit');
        // An invented type is discarded, never passed through.
        expect(resolvePacketDocumentType({ name: 'Notice to Quit', documentType: 'telepathic_notice' })).toBe('notice_to_quit');
    });

    it('an unrecognisable name resolves to nothing rather than a wrong type', () => {
        expect(resolvePacketDocumentType({ name: 'A document' })).toBeUndefined();
    });

    it('normalizePacketArgs validates and attaches the type to every document', () => {
        const packet = normalizePacketArgs({
            jobTitle: 'Recovering possession',
            documents: [
                { name: 'Notice to Quit', purpose: 'To determine the tenancy' },
                { name: 'Demand letter', purpose: 'To demand the arrears' },
            ],
        });
        expect(packet?.documents.map((d) => d.documentType)).toEqual(['notice_to_quit', 'formal_demand_letter']);
    });

    it('the type, the display title and the docKey stay three separate concepts', () => {
        const packet = normalizePacketArgs({
            jobTitle: 'Recovering possession',
            documents: [{ name: "Notice of Owner's Intention to Recover Possession", purpose: 'x', docKey: 'ntq-1' }],
        });
        const doc = packet!.documents[0];
        expect(doc.name).toBe("Notice of Owner's Intention to Recover Possession");
        expect(doc.docKey).toBe('ntq-1');
        expect(doc.documentType).toBe('notice_to_quit');
        expect(doc.documentType).not.toBe(doc.name);
    });
});

describe('PHASE B — the packet actually passes the type and the matter to the pipeline', () => {
    const ALOA_CHAT = read('src/components/aloa/AloaChat.tsx');

    it('buildDraftProTask receives documentType and matter from the packet document', () => {
        expect(ALOA_CHAT).toContain('documentType: doc.documentType');
        expect(ALOA_CHAT).toContain('matterId: packet.matter?.id ?? undefined');
    });

    it('the saved session no longer uses the display title as the document type', () => {
        expect(ALOA_CHAT).not.toContain('documentType: doc.name');
        expect(ALOA_CHAT).toContain('documentType: doc.documentType ?? null');
    });

    it('the pipeline prefers the explicit type over instruction inference', () => {
        const pipeline = read('src/agent-system/draftingPipeline.ts');
        expect(pipeline).toContain('const explicitType = task.documentType');
        expect(pipeline).toContain('upstreamDocumentType = explicitType ??');
    });

    it('the generation path is recorded honestly (blueprint vs prose)', () => {
        const pipeline = read('src/agent-system/draftingPipeline.ts');
        expect(pipeline).toContain('plan.generationPath');
        expect(pipeline).toContain('record(\'planning\', \'completed\'');
        expect(pipeline).toContain('no AST type — prose generation');
    });
});

describe('PHASE D — the quality review controls the document status', () => {
    it('a clean pass is ready for a lawyer review (not legal approval)', () => {
        const r = deriveProductionStatus({
            status: 'completed',
            evaluation: { score: 96, passed: true, failedCritical: 0, findings: [] },
            requiresRevision: false,
        });
        expect(r.status).toBe('ready_for_lawyer_review');
        expect(r.readyForLawyer).toBe(true);
    });

    it('a draft with non-critical findings is marked for review, never ready', () => {
        const r = deriveProductionStatus({
            status: 'completed',
            evaluation: {
                score: 74, passed: false, failedCritical: 0,
                findings: [{ severity: 'major', message: 'No service block' }],
            },
            requiresRevision: true,
        });
        expect(r.status).toBe('needs_review');
        expect(r.readyForLawyer).toBe(false);
        expect(r.summary).toMatch(/needs review/);
        // the findings are preserved for the lawyer
        expect(r.findings).toHaveLength(1);
    });

    it('a draft with CRITICAL findings is blocked, and is never "ready"', () => {
        const r = deriveProductionStatus({
            status: 'completed',
            evaluation: {
                score: 55, passed: false, failedCritical: 2,
                findings: [{ severity: 'critical', message: 'Addressee missing' }],
            },
        });
        expect(r.status).toBe('blocked_by_critical_issue');
        expect(r.readyForLawyer).toBe(false);
        expect(r.summary).toMatch(/critical/);
    });

    it('a critical finding outranks a passing score', () => {
        const r = deriveProductionStatus({
            status: 'completed',
            evaluation: { score: 99, passed: true, failedCritical: 1, findings: [] },
        });
        expect(r.status).toBe('blocked_by_critical_issue');
    });

    it('a failed pipeline is failed, whatever else is present', () => {
        const r = deriveProductionStatus({
            status: 'failed',
            error: 'The model returned an empty draft.',
            evaluation: { score: 100, passed: true, failedCritical: 0, findings: [] },
        });
        expect(r.status).toBe('failed');
        expect(r.readyForLawyer).toBe(false);
    });

    it('a draft with no evaluation at all is NOT promoted to ready', () => {
        // No evaluation means the quality review never ran — a document that was
        // never assessed has not earned readiness.
        const r = deriveProductionStatus({ status: 'completed' });
        expect(r.status).toBe('needs_review');
        expect(r.readyForLawyer).toBe(false);
        expect(r.summary).toMatch(/quality review did not run/);
    });

    it('maps to the ledger statuses the Convex validator accepts', () => {
        expect(ledgerStatusFor('ready_for_lawyer_review')).toBe('ready');
        expect(ledgerStatusFor('needs_review')).toBe('needs_review');
        expect(ledgerStatusFor('blocked_by_critical_issue')).toBe('blocked');
        expect(ledgerStatusFor('failed')).toBe('failed');
    });

    it('the packet path records the derived status and the findings, not an unconditional ready', () => {
        const ALOA_CHAT = read('src/components/aloa/AloaChat.tsx');
        expect(ALOA_CHAT).toContain('deriveProductionStatus(result)');
        expect(ALOA_CHAT).toContain('ledgerStatusFor(production.status)');
        expect(ALOA_CHAT).toContain('findings: production.findings');
    });

    it('the ledger carries the quality outcome so the card and island can agree', () => {
        const ledger = read('convex/packetJobs.ts');
        expect(ledger).toContain('v.literal("needs_review")');
        expect(ledger).toContain('v.literal("blocked")');
        expect(ledger).toContain('quality: v.optional(v.object({');
    });
});

describe('PHASE C / F — context, skills and lifecycle wiring', () => {
    it('the server loader reads the Matter Facts Ledger, firm-scoped', () => {
        const exec = read('convex/agentExecution.ts');
        expect(exec).toContain('.query("matter_facts")');
        expect(exec).toContain('r.firmId === firmId');
        expect(exec).toContain('renderMatterFactsContext(');
    });

    it('the drafting action selects skills through the EXISTING architecture', () => {
        const exec = read('convex/agentExecution.ts');
        expect(exec).toContain('api.knowledgeSystem.getSkillContext');
        expect(exec).toContain("taskType: 'document_production'");
    });

    it('the skill PROCEDURES are injected into the generation prompt', () => {
        const pipeline = read('src/agent-system/draftingPipeline.ts');
        expect(pipeline).toContain('<specialist_procedures>');
        expect(pipeline).toContain('Apply the following specialist procedure(s)');
    });

    it('the skills actually used are recorded on the execution', () => {
        const exec = read('convex/agentExecution.ts');
        expect(exec).toContain('skillVersions: specialistSkills');
    });

    it('a prompt-only session no longer claims generation or validation', () => {
        const chat = read('src/components/aloa/AloaChat.tsx');
        const lifecycle = read('src/legal/executionLifecycle.ts');
        expect(chat).toContain('markOperationSessionPrepared(opRecord');
        expect(lifecycle).toContain('export function markOperationSessionPrepared');
        // the new helper explicitly refuses to claim either stage
        const body = lifecycle.slice(lifecycle.indexOf('export function markOperationSessionPrepared'));
        expect(body).toContain("generation: 'pending'");
        expect(body).toContain("validation: 'pending'");
    });
});

describe('PHASE B — the AST blueprint path actually runs for the acceptance types', async () => {
    // The real slot collector the server uses, so this asserts the SAME thing
    // the pipeline decides at planning time — not a mock.
    const { collectProseSlotSpecs } = await import('../../src/legal/drafting/assemble');
    const { minimalBlueprint } = await import('../../src/legal/drafting/blueprint');
    const { DOCUMENT_TYPE_CATEGORIES } = await import('../../src/legal/drafting/documentTypes');
    const { planDocument } = await import('../../src/agent-system/draftingPipeline');

    const slotsFor = (documentType: string) =>
        collectProseSlotSpecs({
            ...minimalBlueprint(''),
            documents: [{ documentCategory: (DOCUMENT_TYPE_CATEGORIES as Record<string, string>)[documentType] as any, documentType: documentType as any, order: 1 }],
        }).map((s: any) => s.spec.key);

    // [documentType, label, QC category] — the category is the one the
    // classifier assigns, not DOCUMENT_TYPE_CATEGORIES (which is a taxonomy
    // grouping, not a QC profile key).
    const acceptanceTypes: Array<[string, string, string]> = [
        ['notice_to_quit', 'Notice to Quit', 'court_process'],
        ['formal_demand_letter', 'Demand letter', 'court_process'],
        ['written_address', 'Written address', 'written_address'],
        ['tenancy_or_lease_agreement', 'Tenancy agreement', 'contract'],
        ['supporting_affidavit', 'Supporting affidavit', 'affidavit'],
    ];

    for (const [type, label, category] of acceptanceTypes) {
        it(`${label} (${type}) has blueprint slots and plans the blueprint path`, () => {
            const slots = slotsFor(type);
            expect(slots.length, `${type} must expose prose slots`).toBeGreaterThan(0);
            const plan = planDocument(category as any, undefined, 'NG', { documentType: type, slotKeys: slots });
            expect(plan.generationPath).toBe('blueprint');
            expect(plan.upstreamDocumentType).toBe(type);
        });
    }

    it('an unsupported type falls back to prose — and the plan says so honestly', () => {
        const plan = planDocument('court_process', undefined, 'NG', { documentType: null, slotKeys: [] });
        expect(plan.generationPath).toBe('prose');
        expect(plan.upstreamDocumentType).toBeNull();
    });
});
