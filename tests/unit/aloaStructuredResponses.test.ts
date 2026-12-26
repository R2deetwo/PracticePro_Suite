/**
 * aloaStructuredResponses.test.ts — STRUCTURED RESPONSE GUARD + PACKET
 * EXTRACTION + packet-model extensions (interaction round B, 2026-12-26).
 *
 * Pins:
 *  - fenced ```json blocks and bare JSON objects/arrays are HIDDEN from the
 *    chat (complete and, during streaming, unterminated tails);
 *  - INTERACTIVE_FORM payloads are never stripped (the form protocol owns
 *    them);
 *  - LEGAL PROSE IS NEVER STRIPPED — braces, statutes, [BRACKETED
 *    PLACEHOLDERS], partial draft HTML all survive (the anti-rule: no
 *    indiscriminate stripping of legitimate legal text);
 *  - packet-shaped payloads are extracted and VALIDATED into real
 *    DocumentPacket cards (model wrote JSON instead of calling the tool);
 *  - malformed structured payloads are hidden, never rendered as cards;
 *  - normalizePacketArgs: matter/parties/outstanding/sequence passthrough,
 *    per-document dedupe (requirement 10), dependsOn capture;
 *  - buildPacketDraftPrompt: matter context + original briefing preserved
 *    (requirement 11) and the never-invent placeholder rule intact.
 */
import { describe, it, expect } from 'vitest';
import {
    stripStructuredPayloads, extractDocumentPacketPayload,
} from '../../src/utils/aloaStructuredResponses';
import { normalizePacketArgs, buildPacketDraftPrompt } from '../../src/utils/documentPacket';

describe('stripStructuredPayloads — the chat never shows model plumbing', () => {
    it('strips a complete ```json fenced block', () => {
        const text = 'Here is my advice.\n\n```json\n{"internal": true, "debug": [1, 2]}\n```\n\nAsk me anything else.';
        const result = stripStructuredPayloads(text);
        expect(result.text).not.toContain('"internal"');
        expect(result.text).toContain('Here is my advice.');
        expect(result.text).toContain('Ask me anything else.');
        expect(result.stripped).toContain('fenced-json');
    });

    it('strips an unterminated ```json tail — the HALF-STREAMED payload never shows', () => {
        const streamed = 'Working on it.\n\n```json\n{"documents": [{"name": "Writ of Summons", "purp';
        const result = stripStructuredPayloads(streamed);
        expect(result.text).not.toContain('"documents"');
        expect(result.text).not.toContain('Writ of Summons');
        expect(result.text).toContain('Working on it.');
        expect(result.stripped).toContain('unterminated-json');
    });

    it('strips a bare JSON object paragraph (internal metadata)', () => {
        const text = 'The process has three stages.\n\n{"turnId": "t-9", "modelUsed": "pro", "tokens": 42}\n\nStage one is filing.';
        const result = stripStructuredPayloads(text);
        expect(result.text).not.toContain('turnId');
        expect(result.text).toContain('The process has three stages.');
        expect(result.text).toContain('Stage one is filing.');
        expect(result.stripped).toContain('bare-json');
    });

    it('strips bare JSON ARRAYS (requirement 1: no array representations in chat)', () => {
        const text = 'Summary below.\n\n["Writ of Summons", "Statement of Claim", "List of Witnesses"]\n\nAnything else?';
        const result = stripStructuredPayloads(text);
        expect(result.text).not.toContain('Statement of Claim');
        expect(result.stripped).toContain('bare-json');
    });

    it('NEVER strips INTERACTIVE_FORM fenced payloads (the form protocol owns them)', () => {
        const text = '```json\n{"type": "INTERACTIVE_FORM", "fields": [{"name": "tenant", "label": "Tenant name", "kind": "text"}]}\n```';
        const result = stripStructuredPayloads(text);
        expect(result.text).toContain('INTERACTIVE_FORM');
        expect(result.stripped.length).toBe(0);
    });

    it('NEVER strips legal prose that merely contains braces, statutes or [BRACKETED PLACEHOLDERS]', () => {
        const text = [
            'The tenancy falls under the Lagos Tenancy Law 2011 {as amended}.',
            'Serve the notice on {the tenant} at [TENANT ADDRESS] within [30] days.',
            'Where the defendant {does not appear}, judgment may be entered pursuant to the applicable rules of court.',
            'PARTIES: Landlord — [LANDLORD NAME]; Tenant — [TENANT NAME].',
        ].join('\n\n');
        const result = stripStructuredPayloads(text);
        expect(result.text).toBe(text);
        expect(result.stripped.length).toBe(0);
    });

    it('NEVER strips a ``` fence WITHOUT the json tag (legitimate code/draft snippets)', () => {
        const text = 'Use this wording:\n\n```\nBETWEEN: [LANDLORD NAME] of [ADDRESS] and [TENANT NAME]\n```';
        const result = stripStructuredPayloads(text);
        expect(result.text).toContain('BETWEEN: [LANDLORD NAME]');
        expect(result.stripped.length).toBe(0);
    });

    it('NEVER strips partial draft HTML or numbered legal lists', () => {
        const text = '<p>IN THE HIGH COURT OF LAGOS STATE</p>\n\n1. The Claimant filed the writ on 5 January 2026.\n2. Service was effected on 12 January 2026.';
        const result = stripStructuredPayloads(text);
        expect(result.text).toBe(text);
    });
});

describe('extractDocumentPacketPayload — JSON packets become real cards', () => {
    const packetJson = JSON.stringify({
        jobTitle: 'Recovering possession of a tenanted flat in Lagos',
        processSummary: 'Serve notice, obtain possession order, enforce.',
        legalRequirements: 'Lagos Tenancy Law 2011 notice periods apply.',
        documents: [
            { name: 'Notice of Owner\'s Intention to Recover Possession', purpose: 'Terminate the tenancy', legalBasis: 'Lagos Tenancy Law 2011 s.13', dependsOn: [] },
            { name: 'Claim Form — Writ of Summons', purpose: 'Commence the suit', legalBasis: 'Lagos HC Civil Procedure Rules', dependsOn: ['Notice of Owner\'s Intention to Recover Possession'] },
        ],
        matterTitle: 'Okonkwo v. Adeyemi',
        matterCourt: 'Lagos State High Court, Ikeja',
        parties: [{ name: 'Chief Okonkwo', role: 'Landlord' }, { name: 'Bola Adeyemi', role: 'Tenant' }],
        missingInformation: [{ label: 'Tenant\'s forwarding address', detail: 'Needed for the possession order' }],
        recommendedSequence: ['Serve the notice', 'File the writ', 'Serve the writ'],
    });

    it('extracts and VALIDATES a packet the model wrote as JSON instead of calling the tool', () => {
        const text = `I have planned the documents for you.\n\n\`\`\`json\n${packetJson}\n\`\`\`\n\nReview the card below.`;
        const result = extractDocumentPacketPayload(text);
        expect(result).not.toBeNull();
        if (!result) return;
        expect(result.packet.documents.length).toBe(2);
        expect(result.packet.matter?.title).toBe('Okonkwo v. Adeyemi');
        expect(result.packet.matter?.parties?.length).toBe(2);
        expect(result.packet.outstandingInformation?.[0].label).toBe('Tenant\'s forwarding address');
        expect(result.packet.recommendedSequence?.length).toBe(3);
        expect(result.packet.documents[1].dependsOn).toContain('Notice of Owner\'s Intention to Recover Possession');
        // the prose keeps everything EXCEPT the payload
        expect(result.prose).toContain('I have planned the documents for you.');
        expect(result.prose).not.toContain('"documents"');
    });

    it('returns null for ordinary answers (no packet, no card)', () => {
        const text = 'The limitation period for simple contract actions in Lagos is six years from accrual.';
        expect(extractDocumentPacketPayload(text)).toBeNull();
    });

    it('returns null for MALFORMED structured payloads — hidden by the stripper, never rendered as a card', () => {
        const text = '```json\n{"documents": [{"name": broken here\n```';
        const extracted = extractDocumentPacketPayload(text);
        expect(extracted).toBeNull();
        const stripped = stripStructuredPayloads(text);
        expect(stripped.text).not.toContain('broken');
    });

    it('returns null when the JSON parses but carries NO usable documents', () => {
        const text = '```json\n{"note": "internal state", "items": []}\n```';
        expect(extractDocumentPacketPayload(text)).toBeNull();
    });
});

describe('normalizePacketArgs — matter association, dedupe, dependencies (requirements 8/10)', () => {
    it('carries the matter, parties, outstanding information and recommended sequence', () => {
        const packet = normalizePacketArgs({
            jobTitle: 'Possession recovery',
            documents: [{ name: 'Notice to Quit', purpose: 'Terminate tenancy' }],
            matterTitle: 'Okonkwo v. Adeyemi',
            matterId: 'm-9',
            matterCourt: 'Lagos State High Court',
            matterNumber: 'L/1234/2026',
            parties: [{ name: 'Chief Okonkwo', role: 'Claimant' }, { name: '', role: 'Ghost' }],
            missingInformation: [{ label: 'Tenant address', detail: 'For service' }],
            recommendedSequence: ['Serve notice', 'File writ'],
        });
        expect(packet).not.toBeNull();
        expect(packet?.matter).toMatchObject({ title: 'Okonkwo v. Adeyemi', id: 'm-9', court: 'Lagos State High Court', matterNumber: 'L/1234/2026' });
        expect(packet?.matter?.parties?.length).toBe(1); // the nameless party is dropped
        expect(packet?.outstandingInformation?.[0].label).toBe('Tenant address');
        expect(packet?.recommendedSequence?.[0]).toBe('Serve notice');
    });

    it('DEDUPES documents by normalised name — first occurrence wins, dependsOn merge (requirement 10)', () => {
        const packet = normalizePacketArgs({
            jobTitle: 'Bundle',
            documents: [
                { name: 'Witness Statement', purpose: 'Facts of the case', dependsOn: [] },
                { name: 'witness   statement', purpose: 'Duplicate entry', dependsOn: ['Statement of Claim'] },
                { name: 'Statement of Claim', purpose: 'Pleads the case' },
            ],
        });
        expect(packet?.documents.length).toBe(2);
        const ws = packet?.documents.find((d) => d.name.toLowerCase().startsWith('witness'));
        expect(ws?.purpose).toBe('Facts of the case'); // first wins
        expect(ws?.dependsOn).toEqual(['Statement of Claim']); // merged
    });

    it('captures per-document dependsOn (procedural dependencies)', () => {
        const packet = normalizePacketArgs({
            jobTitle: 'Judgment enforcement',
            documents: [
                { name: 'Garnishee Order Nisi', purpose: 'Freeze the debt', dependsOn: ['Order Absolute'] },
                { name: 'Order Absolute', purpose: 'Make the nisi absolute' },
            ],
        });
        expect(packet?.documents[0].dependsOn).toEqual(['Order Absolute']);
    });
});

describe('buildPacketDraftPrompt — matter context and briefing preserved (requirement 11)', () => {
    const packet = normalizePacketArgs({
        jobTitle: 'Possession recovery',
        documents: [
            { name: 'Notice to Quit', purpose: 'Terminate tenancy', dependsOn: [] },
            { name: 'Writ of Summons', purpose: 'Commence suit', dependsOn: ['Notice to Quit'] },
        ],
        matterTitle: 'Okonkwo v. Adeyemi',
        matterCourt: 'Lagos State High Court, Ikeja',
        matterNumber: 'L/1234/2026',
        parties: [{ name: 'Chief Okonkwo', role: 'Landlord' }],
    })!;

    it('every packet draft carries THE MATTER (title, court, number, parties)', () => {
        const prompt = buildPacketDraftPrompt(packet, 1, {
            matterContext: packet.matter,
            conversationContext: 'Draft everything needed to recover the flat.',
        });
        expect(prompt).toContain('THE MATTER: Okonkwo v. Adeyemi [L/1234/2026] — Lagos State High Court, Ikeja.');
        expect(prompt).toContain('Chief Okonkwo (Landlord)');
    });

    it('carries THE ORIGINAL BRIEFING so a late document still answers the request that started the work', () => {
        const prompt = buildPacketDraftPrompt(packet, 1, {
            conversationContext: 'My tenant has refused to pay rent for six months and I want the flat back.',
            briefingContext: 'My tenant has refused to pay rent for six months and I want the flat back.',
        });
        expect(prompt).toContain('THE ORIGINAL BRIEFING');
        expect(prompt).toContain('refused to pay rent for six months');
    });

    it('documents keep their dependency chain in the draft (per-document identity, requirement 8)', () => {
        const prompt = buildPacketDraftPrompt(packet, 1, {});
        expect(prompt).toContain('PREPARED AFTER: Notice to Quit');
        expect(prompt).toContain('THIS DOCUMENT (2 of 2): Writ of Summons');
    });

    it('the never-invent placeholder rule is intact', () => {
        const prompt = buildPacketDraftPrompt(packet, 0, {});
        expect(prompt).toContain('[BRACKETED PLACEHOLDERS]');
        expect(prompt).toContain('never invent parties, dates, amounts, or addresses');
    });
});
