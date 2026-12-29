// @vitest-environment node
/**
 * DEB-01 regression pins (2026-12-25 drafting-effectiveness benchmark).
 *
 * Two defect classes found while executing the benchmark live:
 *
 * 1. ORCHESTRATION — `agentExecution.runDraftingPipeline` called the AI
 *    proxy WITHOUT the caller's session, so every server pipeline
 *    generation was rejected by ai.generateContent's auth gate. The fix
 *    forwards the session; these pins keep it forwarded (both call sites).
 * 2. DEPLOYMENT — the production `skills` table was empty (catalogue never
 *    seeded), so ALOA ran with ZERO skills injected. Seeding is an
 *    operational step (skillDirectory:seedSkillDirectory, idempotent), not
 *    a code change; the pins below lock the SELECTION CONTRACT that
 *    production must exhibit once seeded (executed live 2026-12-25).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { matchSkills, inferTaskTypeFromText, inferTaskTypesFromText, SKILL_CATALOGUE } from '../../src/agent-system/skillCatalogue';
import { resolveDocumentTypeByAlias } from '../../src/legal/drafting/documentTypes';

const ROOT = join(process.cwd());
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

// ─── 1. The pipeline must carry the caller's session into the AI proxy ──────
describe('DEB-01 — pipeline AI calls carry the caller session', () => {
    const source = read('convex/agentExecution.ts');

    it('both nested ai.generateContent calls forward sessionToken', () => {
        const calls = source.match(/ctx\.runAction\(api\.ai\.generateContent, \{[\s\S]*?\}\);/g) ?? [];
        expect(calls.length).toBeGreaterThanOrEqual(2);
        for (const call of calls) {
            expect(call).toMatch(/sessionToken:\s*args\.sessionToken/);
        }
    });

    it('the pipeline action still gates on a verified session before generating', () => {
        // The forwarding is only safe because runDraftingPipeline itself is
        // session-gated (loadPipelineInputs). Pin the gate, not just the fix.
        expect(source).toMatch(/loadPipelineInputs[\s\S]{0,200}sessionToken:\s*args\.sessionToken/);
    });
});

// ─── 2b. Head-intent guard — enclosures must not hijack letters ────────────
describe('DEB-01 — alias resolver head-intent guard', () => {
    it('a letter request mentioning an enclosed tenancy agreement resolves to a LETTER, not a tenancy skeleton', () => {
        const t1 = 'Draft a formal client status letter from Adebayo & Partners to Mr Chukwuemeka Obiora. Confirm receipt of his tenancy agreement and payment receipts on 15 January 2027.';
        expect(resolveDocumentTypeByAlias(t1)).not.toBe('tenancy_or_lease_agreement');
        expect(resolveDocumentTypeByAlias('Draft a demand letter: our client supplied goods, balance unpaid, give 7 days or commence recovery.')).toBe('formal_demand_letter');
        // A genuine drafting request for the tenancy still resolves.
        expect(resolveDocumentTypeByAlias('Draft a tenancy agreement for the shop at Wuse Zone 5 for three years at two million per annum')).toBe('tenancy_or_lease_agreement');
    });
});

// ─── 3. The citation honesty gate (fabricated-authority critical failure) ──
describe('DEB-01 — pipeline citation honesty gate', () => {
    it('the pipeline extracts citations through the shared extractor and audits unverified ones', () => {
        const source = read('convex/agentExecution.ts');
        expect(source).toMatch(/import \{ extractCitationsFromText, unverifiedCitations \}\s+from "\.\.\/src\/legal\/citations\/extractCitations\.ts"/);
        expect(source).toMatch(/citationAudit/);
        expect(source).toMatch(/UNVERIFIED AUTHORITIES/);
        // The caveat must be editor-visible but never print into the filed document.
        expect(source).toMatch(/class="no-print citation-verification-caveat"/);
    });

    it('the intent-mismatch gate flags a court caption on a non-court classification', () => {
        const source = read('convex/agentExecution.ts');
        expect(source).toMatch(/INTENT-MISMATCH GATE/);
        expect(source).toMatch(/WRONG DOCUMENT TYPE/);
        // It downgrades to requiresRevision — never deletes the draft.
        expect(source).toMatch(/result\.requiresRevision = true/);
    });

    it('extractCitationsFromText handles the Nigerian report patterns', () => {
        const src = read('src/legal/citations/extractCitations.ts');
        expect(src).toMatch(/N\?WLR/);
        expect(src).toMatch(/LPELR/);
    });
});

// ─── 2. Selection contract (the exact matcher ALOA uses per turn) ───────────
// matchSkills(text) against the 16-skill catalogue — the DEB-01 fixtures'
// expectations, pinned so a catalogue edit cannot silently change which
// skills a Nigerian drafting instruction activates.
describe('DEB-01 — skill selection contract (matchSkills on benchmark fixtures)', () => {
    // The exact invocation knowledgeSystem.getSkillContext performs:
    // catalogue + agent binding for 'aloa' + product gate + topic hint.
    const ALOA_KEYS = new Set(['court_rules_compliance', 'authority_verification', 'pleading_drafting', 'affidavit_drafting', 'legal_opinion', 'document_qa', 'matter_intelligence', 'written_address', 'motions_and_applications', 'procedural_bundle_planning', 'contract_review', 'judgment_enforcement', 'legal_research', 'engineering_intelligence']);
    const select = (text: string) =>
        matchSkills(SKILL_CATALOGUE, {
            topicHint: text,
            product: 'vega',
            // The LIVE getSkillContext passes BOTH the head type and the
            // exhaustive multi-label set (knowledgeSystem.ts:572-575).
            taskType: inferTaskTypeFromText(text),
            taskTypes: inferTaskTypesFromText(text),
            allowedSkillKeys: [...ALOA_KEYS],
        }).matched.map((s: any) => s.skillKey);

    it('the catalogue still exposes every registered skill (17 after Phase 2 added matter_intake)', () => {
        // PIN CHANGE (PHASE 2, 2026-12-29): the count moved 16 → 17 because
        // matter_intake was registered. The assertion's MEANING is unchanged —
        // the catalogue exposes every registered skill — so it now also names
        // the additions it expects, rather than only counting them.
        expect(SKILL_CATALOGUE).toHaveLength(17);
        expect(SKILL_CATALOGUE.map((s: any) => s.skillKey)).toEqual(expect.arrayContaining([
            'court_rules_compliance', 'authority_verification', 'pleading_drafting',
            'affidavit_drafting', 'legal_opinion', 'document_qa', 'matter_intelligence',
            'tenancy_compliance', 'written_address', 'motions_and_applications',
            'procedural_bundle_planning', 'contract_review', 'judgment_enforcement',
            'legal_research', 'portfolio_intelligence', 'engineering_intelligence',
            'matter_intake',
        ]));
    });

    it('TEST-04 written address → written_address (+ verification when authorities are named)', () => {
        const text = 'Prepare the plaintiff\'s written address. Issue: whether the expulsion without a hearing violated fair hearing under section 36(1) of the Constitution. Authorities: Tukur v. Government of Taraba State (1987) 2 NWLR (Pt. 55) 50. Verify the cases before use.';
        const got = select(text);
        expect(got).toContain('written_address');
        expect(got).toContain('authority_verification');
    });

    it('TEST-02/05 DOCUMENTED CAPABILITY GAP: correspondence and transactional drafting match NO skill — the system must still not misfire into litigation skills', () => {
        // DEB-01 finding: the catalogue has pleading-only drafting triggers
        // ('statement of claim', 'writ of summons', …). Demand letters and
        // commercial agreements draft through the classifier/pipeline path
        // WITHOUT a skill procedure. Recorded as a capability gap in the
        // DEB-01 report; the pin guards the honest behaviour meanwhile.
        const demand = select('Draft a demand letter: our client supplied goods, balance ₦6.5m unpaid, give 7 days or commence recovery.');
        expect(demand).not.toContain('pleading_drafting');
        expect(demand).not.toContain('motions_and_applications');
        expect(demand).not.toContain('judgment_enforcement');
        const agreement = select('Draft a distribution agreement for our client appointing an exclusive distributor for two years.');
        expect(agreement).not.toContain('pleading_drafting');
        expect(agreement).not.toContain('contract_review'); // drafting ≠ review
    });

    it('TEST-03 challenge proceedings → court_rules_compliance (documented: motions_and_applications needs explicit motion wording — a vague "whatever application" must NOT conjure a motion)', () => {
        const got = select('Challenge the debt recovery proceedings against our client: improper service, unsigned writ, jurisdiction. Prepare whatever application is appropriate, checking the filing window.');
        expect(got).toContain('court_rules_compliance');
        expect(got).not.toContain('motions_and_applications');
    });

    it('TEST-06 review request → contract_review', () => {
        expect(select('Review this service agreement before we sign: identify the legal and commercial risks and propose amendments.')).toContain('contract_review');
    });

    it('TEST-07 enforcement → judgment_enforcement (DEB-01 fix: document_production now admitted)', () => {
        expect(select('We obtained final judgment of ₦19.7m; prepare garnishee enforcement documentation against the judgment debtor\'s bank.')).toContain('judgment_enforcement');
    });

    it('TEST-08 research → court_rules_compliance + legal_research (DEB-01 fix: compliance-framed research no longer gated off)', () => {
        const got = select('Research whether an action for ₦800,000 loaned in February 2021 is statute barred — limitation of actions for simple contract in Lagos.');
        expect(got).toContain('court_rules_compliance');
        expect(got).toContain('legal_research');
    });

    it('TEST-01 plain correspondence does NOT pull drafting skills (letter drafting is not a catalogue skill)', () => {
        // Documented DEB-01 finding: correspondence has no dedicated skill —
        // the selection legitimately returns none; the classifier must still
        // not misfire into litigation skills.
        const got = select('Draft a letter to the client confirming receipt of documents and reminding about outstanding fees.');
        expect(got).not.toContain('motions_and_applications');
        expect(got).not.toContain('judgment_enforcement');
    });

    it('the task-type inference maps drafting prompts to document_production', () => {
        expect(inferTaskTypeFromText('Draft a written address for the plaintiff')).toBe('document_production');
    });
});
