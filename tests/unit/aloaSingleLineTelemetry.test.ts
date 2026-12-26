/**
 * aloaSingleLineTelemetry.test.ts — the compact thinking bar (§7)
 * ===========================================================================
 * Owner directive §7.1: the compact single-line bar keeps its animated dots,
 * then shows TINY icons for the agents/skills ACTUALLY participating in the
 * current execution — never every available skill, no row-height increase,
 * no second line. §7.2/§7.3 honesty: the island producers carry real states.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    activityTypeForLabel,
    telemetryIconKeyFor,
    telemetryIconKeysForTurn,
    type TelemetryIconKey,
} from '../../src/assistant/core/activity';

const CHAT_SOURCE = readFileSync(join(process.cwd(), 'src/components/aloa/AloaChat.tsx'), 'utf8');
const BAR_SOURCE = readFileSync(join(process.cwd(), 'src/components/aloa/ActionCard.tsx'), 'utf8');

describe('§7.1 the inline telemetry icon contract', () => {
    it('maps real skill activations to icon families', () => {
        expect(telemetryIconKeyFor('legal_research')).toBe('web');
        expect(telemetryIconKeyFor('search_web')).toBe('web');
        expect(telemetryIconKeyFor('court_rules_compliance')).toBe('litigation');
        expect(telemetryIconKeyFor('procedural_bundle_planning')).toBe('litigation');
        expect(telemetryIconKeyFor('pleading_drafting')).toBe('drafting');
        expect(telemetryIconKeyFor('start_drafting')).toBe('drafting');
        expect(telemetryIconKeyFor('matter_intelligence')).toBe('records');
        expect(telemetryIconKeyFor('verify_citation')).toBe('citation');
        expect(telemetryIconKeyFor('get_tenancy_notice_period')).toBe('rule');
    });

    it('only ACTIVATED skills/tools appear — never the whole catalogue', () => {
        const icons = telemetryIconKeysForTurn(
            [{ skillKey: 'legal_research', name: 'Legal Research' }],
            ['search_web'],
        );
        // One family only: research + search_web are the same icon family.
        expect(icons).toEqual(['web']);
        expect(icons.length).toBeLessThan(Object.keys(TelemetryIconKeys_ALL).length);
    });

    it('deduplicates families and caps at four so the line never wraps', () => {
        const icons = telemetryIconKeysForTurn(
            [
                { skillKey: 'legal_research' },
                { skillKey: 'court_rules_compliance' },
                { skillKey: 'pleading_drafting' },
                { skillKey: 'matter_intelligence' },
                { skillKey: 'authority_verification' },
                { skillKey: 'get_tenancy_notice_period' },
            ],
            ['search_web', 'fetch_web_page', 'plan_document_packet', 'verify_citation', 'run_legal_compliance_check'],
        );
        expect(icons.length).toBe(4);
        expect(new Set(icons).size).toBe(icons.length);
    });

    it('empty turn (no skills, no tools) renders no icons', () => {
        expect(telemetryIconKeysForTurn([], [])).toEqual([]);
    });
});

// The full icon vocabulary — used by the "never the whole catalogue" pin.
const TelemetryIconKeys_ALL: Record<TelemetryIconKey, true> = {
    web: true,
    litigation: true,
    drafting: true,
    records: true,
    citation: true,
    rule: true,
};

describe('§7.1 the bar renders icons inline without growing', () => {
    it('AloaChat renders the icons BETWEEN the dots and the stage text', () => {
        // Source pin: the dots block, then the telemetry icons block, then
        // the stage text — in that order inside the single flex row.
        const dotsIdx = CHAT_SOURCE.indexOf('motion-safe:animate-bounce');
        const iconsIdx = CHAT_SOURCE.indexOf('turnTelemetryIcons.length > 0');
        const labelIdx = CHAT_SOURCE.indexOf('{activity.label}');
        expect(dotsIdx).toBeGreaterThan(0);
        expect(iconsIdx).toBeGreaterThan(dotsIdx);
        expect(labelIdx).toBeGreaterThan(iconsIdx);
    });

    it('icons are h-3.5 shrink-0 — the row height and single line are unchanged', () => {
        expect(CHAT_SOURCE).toContain('w-3.5 h-3.5');
        expect(CHAT_SOURCE).toContain('flex-shrink-0');
        // The stage label still truncates (never wraps to a second line).
        expect(CHAT_SOURCE).toMatch(/text-2xs font-medium text-primary-700 dark:text-primary-300 truncate/);
    });

    it('the icons come from real activations (the skill context + the tool loop)', () => {
        // The activation sources are the per-turn skill context match and the
        // actually-invoked tool calls — not a canned sequence.
        expect(CHAT_SOURCE).toContain('activatedSkills');
        expect(CHAT_SOURCE).toContain('activatedTools');
        expect(CHAT_SOURCE).toContain('telemetryIconKeysForTurn');
    });
});

describe('§7.2 the retrieval stages classify truthfully', () => {
    it('the corpus stage is a searching_authorities stage', () => {
        expect(activityTypeForLabel('Searching the Nigerian legal corpus…')).toBe('searching_authorities');
        expect(activityTypeForLabel('Checking rules & forms…')).toBe('searching_authorities');
        expect(activityTypeForLabel('Searching the web (parallel queries)…')).toBe('searching_web');
        expect(activityTypeForLabel('Searching records…')).toBe('searching_records');
    });
});
