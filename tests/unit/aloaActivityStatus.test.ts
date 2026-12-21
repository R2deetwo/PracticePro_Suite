import { describe, expect, it } from 'vitest';
import {
    activityForTool,
    activityFromLabel,
    activityTypeForLabel,
    capitalise,
    isUserCancellation,
    CANCELLED_TEXT,
} from '../../src/assistant/core/activity';
import { AIRequestQueue } from '../../src/utils/aiRequestQueue';

/**
 * ALOA OVERHAUL (2026-12-21) — the AI activity-status contract.
 *
 * Owner requirement (Part 4): "Do not rely exclusively on a generic spinner…
 * the displayed message must reflect the actual work being performed."
 * These tests pin:
 *   1. EVERY declared tool maps to a truthful human sentence (the 12
 *      legal-engine tools used to render as "query_financials" etc.);
 *   2. ad-hoc status strings still classify into real stages;
 *   3. Stop (user cancellation) is distinguishable from a timeout — the
 *      queue reports a cancellation, never a fake "Request Timed Out".
 */
describe('ALOA activity — every tool gets a truthful human label', () => {
    const TOOL_NAMES = [
        'search_web', 'fetch_web_page', 'query_firm_data', 'get_workflow_history',
        'plan_document_packet', 'start_drafting', 'analyze_document', 'get_note_details',
        'create_matter', 'create_contact', 'create_task', 'create_event', 'create_property',
        'navigate_to', 'execute_quick_action', 'update_open_form', 'draft_workflow',
        'open_matter_ingestion_wizard', 'query_financials', 'tax_compliance_preflight',
        'run_legal_compliance_check', 'verify_citation', 'check_sc_filing_window',
        'compute_frep_timeline', 'plan_enforcement', 'compute_post_judgment_interest',
        'strip_argumentative_content', 'check_lawyer_filing_readiness',
        'get_tenancy_notice_period',
    ];

    it('no declared tool falls through to the raw snake_case name', () => {
        for (const name of TOOL_NAMES) {
            const a = activityForTool(name, {});
            expect(a.label, name).not.toContain('_');
            expect(a.label.length).toBeGreaterThan(3);
            expect(a.tool).toBe(name);
            expect(a.status).toBe('active');
        }
    });

    it('web tools name the actual subject of the work', () => {
        expect(activityForTool('search_web', { query: 'Lagos filing deadlines' }).label)
            .toContain('Lagos filing deadlines');
        expect(activityForTool('fetch_web_page', { url: 'https://courtng.example.gov/rules' }).label)
            .toBe('Reading courtng.example.gov');
        expect(activityForTool('query_firm_data', { query: 'Chinedu' }).label)
            .toContain('matter records');
    });

    it('drafting + legal-engine tools name the real operation', () => {
        expect(activityForTool('start_drafting', { title: 'Motion on Notice' }).label)
            .toBe('Preparing “Motion on Notice” in DraftPro');
        expect(activityForTool('verify_citation').label).toBe('Checking available citations');
        expect(activityForTool('get_tenancy_notice_period').label).toBe('Checking the tenancy notice period');
        expect(activityForTool('compute_post_judgment_interest').label).toBe('Computing post-judgment interest');
    });

    it('an unknown tool still reads as a sentence, never raw snake_case', () => {
        const a = activityForTool('brand_new_tool');
        expect(a.label).toBe('Brand New Tool');
    });
});

describe('ALOA activity — ad-hoc status strings classify into real stages', () => {
    it('maps the legacy labels to their stage types', () => {
        expect(activityTypeForLabel('Searching the web (parallel queries)…')).toBe('searching_web');
        expect(activityTypeForLabel('Checking rules & forms…')).toBe('searching_authorities');
        expect(activityTypeForLabel('Searching records…')).toBe('searching_records');
        expect(activityTypeForLabel('Reading 3 websites…')).toBe('searching_web');
        expect(activityTypeForLabel('Writing…')).toBe('preparing_draft');
        expect(activityTypeForLabel('Waiting for earlier requests…')).toBe('queued');
        expect(activityFromLabel('Thinking…').id).toBe('working:Thinking…');
    });

    it('capitalise is safe on empty strings', () => {
        expect(capitalise('')).toBe('');
        expect(capitalise('reading')).toBe('Reading');
    });
});

describe('ALOA activity — Stop is a cancellation, never a fake timeout', () => {
    const tick = () => new Promise<void>((r) => setTimeout(r, 0));

    it('cancelAll reports the cancellation text for the in-flight task', async () => {
        const q = new AIRequestQueue(5_000);
        const errors: string[] = [];
        q.enqueue({
            id: 'running',
            execute: () => new Promise<string>((r) => setTimeout(() => r('late'), 20)),
            onSuccess: () => {},
            onError: (e) => errors.push(e.message),
        }).catch(() => {});
        await tick();
        q.cancelAll();
        await tick();
        expect(errors).toEqual([CANCELLED_TEXT]);
        expect(isUserCancellation(new Error(CANCELLED_TEXT))).toBe(true);
        expect(isUserCancellation(new Error('Request timed out after 120 seconds. Please check your connection and try again.'))).toBe(false);
    });

    it('a genuine timeout still reports the real deadline', async () => {
        const q = new AIRequestQueue(30);
        const errors: string[] = [];
        q.enqueue({
            id: 'hung',
            execute: () => new Promise<string>(() => { /* never settles */ }),
            onSuccess: () => {},
            onError: (e) => errors.push(e.message),
        }).catch(() => {});
        await new Promise((r) => setTimeout(r, 60));
        expect(errors[0]).toMatch(/timed out after 1 seconds/);
    });
});
