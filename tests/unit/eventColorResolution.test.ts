import { describe, expect, it } from 'vitest';
import {
    getEventTypeColorClass,
    normalizeEventColor,
    resolveEventColor,
    resolveEventColorClass,
} from '../../src/utils/colorUtils';

/**
 * CALENDAR COLOUR FIX (2026-12-21) — the owner's report:
 *
 *   "You have not brought back the color coding of the events on the
 *    calendar. for some reason they are all grey now."
 *
 * Root cause: the firm's seeded event types store HEX colours
 * (#ef4444, #f59e0b, #3b82f6, #f97316, #10b981 — convex/myFunctions.ts
 * defaultEventTypes) while getEventTypeColorClass only recognised the eight
 * palette NAMES, so every real event fell through to the grey bg-dim-500
 * default. These tests pin the fix:
 *   1. seeded hex colours resolve to their palette class;
 *   2. an event whose type is missing/renamed resolves through an alias
 *      ('Hearing' ↔ 'Court Hearing') or a stable palette colour — never grey;
 *   3. the full calendar and the dashboard mini-calendar share the resolver.
 */
describe('Calendar colour fix — seeded hex event-type colours', () => {
    it('maps the five seeded legal event types to their palette classes', () => {
        // convex/myFunctions.ts defaultEventTypes
        expect(resolveEventColor('Court Hearing', [{ name: 'Court Hearing', color: '#ef4444' }])).toBe('red');
        // #f59e0b is amber — nearest palette sibling is yellow (distinct from
        // the red/orange used by hearings and deadlines).
        expect(resolveEventColor('Mention', [{ name: 'Mention', color: '#f59e0b' }])).toBe('yellow');
        expect(resolveEventColor('Client Meeting', [{ name: 'Client Meeting', color: '#3b82f6' }])).toBe('blue');
        expect(resolveEventColor('Filing Deadline', [{ name: 'Filing Deadline', color: '#f97316' }])).toBe('orange');
        expect(resolveEventColor('Consultation', [{ name: 'Consultation', color: '#10b981' }])).toBe('green');
    });

    it('getEventTypeColorClass accepts hex values and colour aliases directly', () => {
        expect(getEventTypeColorClass('#ef4444')).toBe('bg-red-500');
        expect(getEventTypeColorClass('#3b82f6')).toBe('bg-blue-500');
        expect(getEventTypeColorClass('#10b981')).toBe('bg-green-500');
        expect(getEventTypeColorClass('amber')).toBe('bg-yellow-500');
        expect(getEventTypeColorClass('emerald')).toBe('bg-green-500');
        expect(getEventTypeColorClass('blue')).toBe('bg-blue-500');
    });

    it('normalises short hex and returns undefined for unrecognised values', () => {
        expect(normalizeEventColor('#f00')).toBe('red');
        expect(normalizeEventColor('#0f0')).toBe('green');
        expect(normalizeEventColor('not-a-colour')).toBeUndefined();
        expect(normalizeEventColor('')).toBeUndefined();
        expect(normalizeEventColor(null)).toBeUndefined();
    });
});

describe('Calendar colour fix — unmatched or legacy event types never render grey', () => {
    it('a legacy raw purpose matches the firm type it is an alias of', () => {
        // legacy Vox/AI writers stored 'Hearing' while the firm type is 'Court Hearing'
        const types = [{ name: 'Court Hearing', color: '#ef4444' }];
        expect(resolveEventColor('Hearing', types)).toBe('red');
        expect(resolveEventColor('Court', types)).toBe('red');
    });

    it('an unknown type keeps ONE stable representative colour', () => {
        const a = resolveEventColor('Statutory Insurance Audit');
        const b = resolveEventColor('Statutory Insurance Audit');
        expect(a).toBe(b);
        expect(a).toMatch(/^(red|orange|yellow|green|blue|purple|pink|indigo)$/);
        // and the class it produces is a real palette class, never the grey fallback
        expect(resolveEventColorClass('Statutory Insurance Audit')).not.toBe('bg-dim-500');
    });

    it('an empty eventTypes list still yields a colour (dots no longer vanish)', () => {
        expect(resolveEventColorClass('Court Hearing', [])).not.toBe('bg-dim-500');
        expect(resolveEventColorClass('Court Hearing', null)).not.toBe('bg-dim-500');
    });

    it('case and punctuation drift between event and type rows resolves', () => {
        expect(resolveEventColor('court hearing', [{ name: 'Court Hearing', color: '#ef4444' }])).toBe('red');
        expect(resolveEventColor('Filing  Deadline', [{ name: 'Filing Deadline', color: '#f97316' }])).toBe('orange');
    });
});
