/**
 * Phase 0 diagnostics for the DraftPro writ-of-summons defect report.
 *
 * READ-ONLY repro: no source behaviour is changed here. Each `it` prints the
 * literal evidence the owner asked for (D2 resolver outputs, D3 path + HTML).
 */
import { describe, it, expect } from 'vitest';
import { resolveDocumentTypeByAlias, DOCUMENT_TYPE_CATEGORIES, DOCUMENT_TYPE_LABELS } from '../../../src/legal/drafting/documentTypes';
import { hydrate } from '../../../src/legal/drafting/hydrate';
import { minimalBlueprint } from '../../../src/legal/drafting/blueprint';
import { assembleBundle, collectProseSlotSpecs } from '../../../src/legal/drafting/assemble';
import { bundleToHtml } from '../../../src/legal/drafting/astToHtml';
import { finalizeDraftHtml } from '../../../src/utils/draftHtml';
import type { DocumentType } from '../../../src/legal/drafting/documentTypes';

const TITLE = 'Writ of Summons';

/** The user's literal request (owner screenshot). */
const USER_REQUEST = 'Draft a sample writ of summons in Lagos';

/**
 * CONSTRUCTED (not logged) representative ALOA prompt: the start_drafting tool
 * description (geminiService.ts:192) REQUIRES the model to carry "the job/
 * process, that document's purpose, its legal basis, and the parties/facts".
 * A compliant prompt for a writ therefore names the statement of claim in the
 * purpose clause. Wording here mirrors that contract; it is not a transcript.
 */
const CONSTRUCTED_ALOA_PROMPT = [
    'Draft a Writ of Summons to commence an action in the High Court of Lagos State.',
    'Job/process: commencement of an action by writ of summons under the Lagos State High Court (Civil Procedure) Rules.',
    'Purpose: to command the Defendant to appear and defend the action; the Claimant\'s statement of claim is to be endorsed on or delivered with the writ.',
    'Parties: Claimant — [CLAIMANT NAME]; Defendant — [DEFENDANT NAME].',
    'Relief sought: [RELIEF SOUGHT].',
].join('\n');

/** Same prompt with a trailing playbook/citation-style context block. */
const WITH_TRAILING_CONTEXT = `${CONSTRUCTED_ALOA_PROMPT}\n\n--- FIRM PLAYBOOK (reference) ---\nUndefended list matters in this firm follow: Demand Letter → Writ → Statement of Claim → Judgment.\n--- END ---`;

function firstSentence(s: string): string {
    const m = s.match(/^[^.!?]+[.!?]?/);
    return m ? m[0] : s;
}

function blueprintFor(documentType: DocumentType) {
    return {
        ...minimalBlueprint(''),
        documents: [{ documentCategory: DOCUMENT_TYPE_CATEGORIES[documentType], documentType, order: 1 }],
    };
}

/** A model-shaped fill that carries the three body defects the owner saw. */
const DEFECT_FILL = [
    '1.',
    "1. The Claimant's claim is for [RELIEF SOUGHT] arising from [BRIEF FACTS].",
    '[NOTE: Specific material facts, dates, amounts were not provided — insert before filing.]',
    '[DESCRIPTION OF CLAIMANT, E.G., CORPORATE BODY OR PRIVATE INDIVIDUAL]',
].join('\n\n');

function render(documentType: DocumentType, matterCourt?: string | null, firm?: { name: string; address: string; email: string | null; phone: string | null } | null) {
    const blueprint = blueprintFor(documentType);
    const ctx = hydrate({
        blueprint,
        matter: matterCourt ? { id: 'm1', title: 'Sample', suitNumber: null, court: matterCourt, judicialDivision: null, parties: null, attorneyNotes: null } as any : null,
        firm: (firm ?? { name: 'Teeters & Co', address: 'Address Pending', email: null, phone: null }) as any,
        user: null, // agentExecution.ts:326 — no signer ⇒ user:null ⇒ counsel missing
        caseNotes: [],
    });
    const specs = collectProseSlotSpecs(blueprint);
    const fills: Record<number, Record<string, string>> = { 0: {} };
    for (const s of specs) fills[0][s.spec.key] = DEFECT_FILL;
    const bundle = assembleBundle({ blueprint, ctx, fills });
    const raw = bundleToHtml(bundle);
    return { ctx, raw, html: finalizeDraftHtml(raw), slotKeys: specs.map((s) => s.spec.key) };
}

function textLines(html: string): string[] {
    return html
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|h[1-6]|li)>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .split('\n')
        .map((l) => l.replace(/&nbsp;/g, ' ').trim())
        .filter((l) => l.length > 0);
}

describe('Phase 0 / D2 — resolveDocumentTypeByAlias on the real instruction shapes', () => {
    it('prints resolver output for full instructions, title only and first sentence', () => {
        const cases: Array<[string, string]> = [
            ['(a) bare user request', USER_REQUEST],
            ['(b) constructed ALOA prompt', CONSTRUCTED_ALOA_PROMPT],
            ['(c) prompt + trailing playbook context', WITH_TRAILING_CONTEXT],
        ];
        const out: Record<string, unknown> = {};
        for (const [label, instr] of cases) {
            out[label] = {
                full: resolveDocumentTypeByAlias(instr),
                title_only: resolveDocumentTypeByAlias(TITLE),
                first_sentence: resolveDocumentTypeByAlias(firstSentence(instr)),
                label: DOCUMENT_TYPE_LABELS[resolveDocumentTypeByAlias(instr) as DocumentType],
            };
        }
        console.log('D2 RESOLVER OUTPUT\n' + JSON.stringify(out, null, 2));

        // B3 as recorded in the Phase 0 report (pre-fix): the constructed prompt
        // resolved to statement_of_claim. After the §1.2 head-intent fix the
        // primary is the writ; the named statement of claim is a companion.
        expect(resolveDocumentTypeByAlias(USER_REQUEST)).toBe('writ_of_summons');
        expect(resolveDocumentTypeByAlias(TITLE)).toBe('writ_of_summons');
        expect(resolveDocumentTypeByAlias(CONSTRUCTED_ALOA_PROMPT)).toBe('writ_of_summons');
    });
});

describe('Phase 0 / D3 — which path ran, and what the template renders', () => {
    it('prints the hijacked path and the rendered HTML head for both types', () => {
        const resolved = resolveDocumentTypeByAlias(CONSTRUCTED_ALOA_PROMPT) as DocumentType;
        const writ = blueprintFor('writ_of_summons');
        const slotKeys = collectProseSlotSpecs(writ).map((s) => s.spec.key);
        // draftingPipeline.ts:306 — blueprint path iff upstream type && slot keys
        const generationPath = resolved && slotKeys.length ? 'blueprint' : 'prose';

        const socDefault = render('statement_of_claim');           // what actually ran (no matter court)
        const writDefault = render('writ_of_summons');            // correct type, no matter court
        const writLagos = render('writ_of_summons', 'High Court of Lagos State'); // with Lagos court

        const report = {
            resolved_documentType: resolved,
            resolved_label: DOCUMENT_TYPE_LABELS[resolved],
            plan_upstreamDocumentType: resolved,
            generationPath,
            writ_slotKeys: slotKeys,
            hijacked_render_headline: textLines(socDefault.html).slice(0, 4),
            writ_no_matter_head: textLines(writDefault.html).slice(0, 6),
            writ_lagos_matter_head: textLines(writLagos.html).slice(0, 6),
            writ_checks: {
                has_high_court_of_lagos_state_line: writDefault.html.includes('IN THE HIGH COURT OF LAGOS STATE'),
                has_judicial_division_placeholder: /JUDICIAL DIVISION/.test(writDefault.html),
                has_split_day_month: /\[\[?DAY\]\]?|>DAY</.test(writDefault.html) && /MONTH/.test(writDefault.html),
                note_leaks_into_body: writDefault.html.includes('[NOTE:'),
                eg_placeholder_leaks: writDefault.html.includes('E.G.'),
                empty_numbered_paragraph: /<p>1\.<\/p>/.test(writDefault.html),
                duplicate_numbering: (writDefault.html.match(/<p>1\.\s/g) || []).length > 1,
                address_pending_rendered_as_firm_address: writDefault.html.includes('Address Pending'),
                counsel_missing_pill: /COUNSEL NAME/.test(writDefault.html),
                indeorsement_typo: /INDEORSEMENT/.test(writDefault.html),
                page_break_present: /page-break|data-type="page-break"|pageBreak/.test(writDefault.html),
            },
            hydrated_missing_fields: Object.entries(writDefault.ctx.firm)
                .filter(([, v]) => (v as any).source === 'missing')
                .map(([k]) => `firm.${k}`),
            jurisdiction_profile: (writDefault.ctx.jurisdiction as any).key,
            jurisdiction_profile_with_lagos_matter: (writLagos.ctx.jurisdiction as any).key,
            // Raw HTML evidence for the ambiguous checks (pills hide their brackets).
            raw_date_line: (writDefault.raw.match(/DATED at[^<]*(<[^>]+>[^<]*)*/i) || [''])[0].slice(0, 220),
            raw_numbered_paragraphs: (writDefault.raw.match(/<p>1\.[^<]*<\/p>/g) || []).slice(0, 3),
            raw_note_form: /NOTE:/.test(writDefault.html)
                ? (writDefault.html.match(/<(span|p)[^>]*>[^<]*NOTE:[^<]*/i) || ['(NOTE present)'])[0].slice(0, 160)
                : '(absent)',
            note_present_any_form: /NOTE:/.test(writDefault.html),
        };
        console.log('D3 PATH + RENDER\n' + JSON.stringify(report, null, 2));

        expect(generationPath).toBe('blueprint');
        expect(resolved).toBe('writ_of_summons');
    });
});
