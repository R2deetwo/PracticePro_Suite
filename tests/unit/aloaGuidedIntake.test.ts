/**
 * PHASE 2 (guided intake, 2026-12-29) — static pins for the guided-intake wiring.
 * Add-only: nothing here weakens an existing pin.
 *
 * What must hold:
 *   • `submit_intake_sheet` is declared, gated to ALOA ONLY through the one
 *     ASSISTANT_ENGINE_ACCESS contract, and mapped to the grounding engine;
 *   • the tool handler WRITES NOTHING — no `convex.mutation` anywhere in it
 *     (house rule 1: the model never executes a state-changing action);
 *   • the CARD never mutates either — only the confirm hook does, and the card
 *     imports nothing from convex/react;
 *   • the confirm hook binds through Phase 1's `bindAloaConversationToMatter`;
 *   • `getSkillContext` UNIONs the caller's extra task types with its own
 *     inference — it can add an intent, never remove one;
 *   • the `matter_intake` skill is bound to ALOA and not to ARIA, and the
 *     grounding engine is allowed for ALOA and forbidden for ARIA.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const GEMINI = read('src/services/geminiService.ts');
const ALOA_CHAT = read('src/components/aloa/AloaChat.tsx');
const CARD = read('src/components/aloa/IntakeSheetCard.tsx');
const CONFIRM = read('src/components/aloa/useIntakeConfirm.ts');
const ENGINE_ACCESS = read('src/constants/loadPrompts.ts');
const REGISTRY = read('src/agent-system/registry.ts');
const KNOWLEDGE = read('convex/knowledgeSystem.ts');
const SCHEMA = read('convex/schema.ts');

/** The body of a tool dispatch case, from its label to the next `} else if`. */
function dispatchCase(label: string): string {
    const start = ALOA_CHAT.indexOf(`} else if (name === '${label}')`);
    if (start < 0) return '';
    const rest = ALOA_CHAT.slice(start + 1);
    const next = rest.indexOf("} else if (name === '");
    return next < 0 ? ALOA_CHAT.slice(start) : ALOA_CHAT.slice(start, start + 1 + next);
}

describe('Phase 2 — the tool is declared, ALOA-only and writes nothing', () => {
    it('declares submit_intake_sheet with the intake-sheet parameters', () => {
        expect(GEMINI).toContain('name: "submit_intake_sheet"');
        for (const field of ['clientName', 'matterTitle', 'opposingParties', 'otherParties', 'amounts', 'gaps']) {
            expect(GEMINI).toContain(field);
        }
        expect(GEMINI).toContain('kobo');
    });

    it('maps the tool to the grounding engine', () => {
        expect(GEMINI).toContain("submit_intake_sheet: 'src/legal/intake/intakeSheet.ts'");
    });

    it('gates it to ALOA only through the ONE engine-access contract', () => {
        // ALOA allows the engine; ARIA forbids it. buildToolDeclarations filters on
        // exactly this map, so no parallel permission system can drift.
        const aloaBlock = ENGINE_ACCESS.slice(ENGINE_ACCESS.indexOf('aloa: {'), ENGINE_ACCESS.indexOf('aria: {'));
        const ariaBlock = ENGINE_ACCESS.slice(ENGINE_ACCESS.indexOf('aria: {'));
        expect(aloaBlock).toContain("'src/legal/intake/intakeSheet.ts'");
        expect(ariaBlock).toContain("'src/legal/intake/intakeSheet.ts'");
        // and the forbidden lists are the ones that matter
        expect(ariaBlock).toMatch(/forbidden:\s*\[[^\]]*intakeSheet/);
    });

    it('the dispatch handler grounds the sheet and WRITES NOTHING', () => {
        const body = dispatchCase('submit_intake_sheet');
        expect(body).toContain('groundIntakeSheet(');
        expect(body).not.toMatch(/convex\.mutation|useMutation|ctx\.db/);
        expect(body).toContain("type: 'intakeSheet'");
    });

    it('grounds against BOTH the original narrative and the shielded text the model received', () => {
        const body = dispatchCase('submit_intake_sheet');
        expect(body).toContain('stripPII(narrative)');
        expect(body).toContain('shieldedText');
    });
});

describe('Phase 2 — the card never mutates', () => {
    it('IntakeSheetCard contains no convex mutation, no useMutation and no convex/react import', () => {
        expect(CARD).not.toMatch(/convex\.mutation/);
        expect(CARD).not.toMatch(/useMutation/);
        expect(CARD).not.toMatch(/from 'convex\/react'/);
        // the only writer it touches is the confirm hook
        expect(CARD).toContain("import { useIntakeConfirm } from './useIntakeConfirm'");
    });

    it('the card states that nothing is created until the lawyer confirms', () => {
        expect(CARD).toContain('nothing is created until you confirm');
        expect(CARD).toContain('Confirm and create matter');
        expect(CARD).toContain('Not a new matter');
    });

    it('shows an ungrounded value as an unconfirmed chip, using text and a marker', () => {
        expect(CARD).toContain('unconfirmed — check');
    });
});

describe('Phase 2 — the confirm hook is the only writer', () => {
    it('binds the thread through Phase 1\'s bindAloaConversationToMatter', () => {
        expect(CONFIRM).toContain('api.myFunctions.bindAloaConversationToMatter');
    });

    it('reuses the existing create paths instead of a parallel writer', () => {
        expect(CONFIRM).toContain('onAddMatter(');
        expect(CONFIRM).toContain('handleAddContact(');
        expect(CONFIRM).toContain("documentActions.handleAddMatterNote");
        // the verbatim note, never summarised
        expect(CONFIRM).toContain("'Intake narrative (verbatim)'");
    });

    it('reports the failed step, and the card says the sheet is kept', () => {
        expect(CONFIRM).toContain('setFailedStep');
        expect(CONFIRM).toContain('failedStep');
        // the honesty line is rendered where the lawyer reads it — on the card
        expect(CARD).toContain('The sheet is kept');
    });

    it('never auto-merges an existing contact — the user picks or creates', () => {
        expect(CONFIRM).toContain('existingContactId');
        expect(CONFIRM).toContain('contactsMatchingName');
    });
});

describe('Phase 2 — skills and the union', () => {
    it('matter_intake is bound to ALOA and not to ARIA', () => {
        const aloaLine = REGISTRY.slice(REGISTRY.indexOf("agentKey: 'aloa'"), REGISTRY.indexOf("agentKey: 'aria'"));
        const ariaLine = REGISTRY.slice(REGISTRY.indexOf("agentKey: 'aria'"), REGISTRY.indexOf("agentKey: 'drafting'"));
        expect(aloaLine).toContain("'matter_intake'");
        expect(ariaLine).not.toContain("'matter_intake'");
    });

    it('extraTaskTypes is UNIONED with the server-side inference, never a replacement', () => {
        expect(KNOWLEDGE).toContain('extraTaskTypes: v.optional(v.array(v.string()))');
        expect(KNOWLEDGE).toContain('[...new Set([...inferredTaskTypes, ...(args.extraTaskTypes ?? [])])]');
    });

    it('AloaChat passes matter_intake only when its own detector says so', () => {
        expect(ALOA_CHAT).toContain("extraTaskTypes: detectIntakeNarrative(content, { hasMatter: false }).isIntake");
        expect(ALOA_CHAT).toContain("? ['matter_intake']");
    });
});

describe('Phase 2 — the schema is untouched by this phase', () => {
    it('adds no table and no index for intake (the sheet lives on the message row)', () => {
        expect(SCHEMA).not.toContain('aloaIntake');
        expect(SCHEMA).not.toContain('intakeSheets');
    });

    it('the grounding engine is a pure module — no React, no Convex imports', () => {
        const engine = read('src/legal/intake/intakeSheet.ts');
        expect(engine).not.toMatch(/from 'react'/);
        expect(engine).not.toMatch(/from 'convex\/react'/);
        expect(engine).not.toMatch(/from '\.\.\/\.\.\/convex/);
        // it may use the one pure Lagos date helper
        expect(engine).toContain("from '../../utils/lagosDate'");
    });
});
