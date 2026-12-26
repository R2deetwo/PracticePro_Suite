/**
 * actionValidation.test.ts — the phantom-action guard
 * ===========================================================================
 * Owner directive §4.3, every mandated case:
 *
 *   • empty execution            → no action card
 *   • failed generation          → no action card
 *   • pending generation         → no completed-document action
 *   • success + persistence      → valid action card
 *   • missing entity id          → no action card
 *   • invalid type/route         → no action card
 *   • deleted document           → stale action suppressed
 *   • cross-workspace entity     → access denied
 *   • valid doc, missing meta    → grounded title, nothing invented
 *
 * Plus the §4.2 hard ban: "Open Item" / "Open Document" / "Open Draft"
 * never render — without a concrete label, NOTHING renders.
 */
import { describe, expect, it } from 'vitest';
import {
    BANNED_GENERIC_LABELS,
    groundedActionTitle,
    hasConcreteLabel,
    validateSystemAction,
} from '../../src/utils/actionValidation';

describe('§4.3 the mandated action-state cases', () => {
    it('empty execution (a web search with zero results) renders NO action card', () => {
        // THE triggering defect: a failed Lagos tenancy search rendered
        // "System Action Available → Open Item" over nothing.
        const verdict = validateSystemAction({ type: 'web_search', resultCount: 0 });
        expect(verdict).toEqual({ valid: false, reason: expect.stringContaining('no results') });
    });

    it('failed generation renders no action card', () => {
        const verdict = validateSystemAction({ type: 'draft', status: 'failed', entity: { id: 'draft-1', exists: true } });
        expect(verdict.valid).toBe(false);
        expect((verdict as any).reason).toContain('failed');
    });

    it('pending generation produces no completed-document action', () => {
        const verdict = validateSystemAction({ type: 'draft', status: 'pending', entity: { id: 'draft-1', exists: true } });
        expect(verdict.valid).toBe(false);
        expect((verdict as any).reason).toContain('pending');
    });

    it('successful generation + persistence yields a valid action card', () => {
        // start_drafting persists the draft session BEFORE the card is built.
        const verdict = validateSystemAction({
            type: 'draft',
            status: 'completed',
            label: 'Resume Drafting',
            entity: { id: 'draft:pkt-demo:pre-action-demand-letter', exists: true },
        });
        expect(verdict).toEqual({ valid: true });
    });

    it('a real document displays its real name, not a generic', () => {
        const verdict = validateSystemAction({
            type: 'draft',
            status: 'completed',
            entity: { id: 'draft-1', title: 'Pre-Action Demand Letter', exists: true },
        });
        expect(verdict).toEqual({ valid: true });
    });

    it('missing entity id renders no action card', () => {
        const verdict = validateSystemAction({ type: 'draft', status: 'completed', entity: { exists: false } });
        expect(verdict.valid).toBe(false);
    });

    it('invalid action type renders no action card', () => {
        const verdict = validateSystemAction({ type: 'quantum_teleport', status: 'completed' });
        expect(verdict.valid).toBe(false);
        expect((verdict as any).reason).toContain('unknown action type');
    });

    it('deleted document: stale action is suppressed', () => {
        const verdict = validateSystemAction({
            type: 'draft',
            status: 'completed',
            label: 'Resume Drafting',
            entity: { id: 'draft-1', exists: false },
        });
        expect(verdict.valid).toBe(false);
        expect((verdict as any).reason).toContain('no longer exists');
    });

    it('cross-workspace entity: access denied', () => {
        const verdict = validateSystemAction({
            type: 'note',
            status: 'completed',
            label: 'Open Note',
            entity: { id: 'note-9', type: 'note', title: 'The other firm’s note', exists: true },
            ownership: { entityFirmId: 'firm-b', callerFirmId: 'firm-a' },
        });
        expect(verdict.valid).toBe(false);
        expect((verdict as any).reason).toContain('access denied');
    });

    it('valid document with missing optional metadata uses a grounded title', () => {
        expect(groundedActionTitle({ title: '' , entityType: 'document' })).toBe('Saved document');
        expect(groundedActionTitle({ title: undefined, fallbackKind: 'note' })).toBe('Saved note');
        expect(groundedActionTitle({ title: 'Pre-Action Demand Letter' })).toBe('Pre-Action Demand Letter');
    });

    it('a completed web search WITH results is a valid card', () => {
        const verdict = validateSystemAction({
            type: 'web_search',
            status: 'completed',
            label: 'View Web Results',
            resultCount: 5,
        });
        expect(verdict).toEqual({ valid: true });
    });

    it('an empty payload analysis renders no card', () => {
        expect(validateSystemAction({ type: 'analysis', status: 'completed', payloadCount: 0 }).valid).toBe(false);
        expect(validateSystemAction({ type: 'analysis', status: 'completed', payloadCount: 1 }).valid).toBe(true);
    });
});

describe('§4.2 the generic-label ban', () => {
    it('the banned set is exactly the mandated trio', () => {
        expect(BANNED_GENERIC_LABELS).toEqual(['open item', 'open document', 'open draft']);
    });

    it('generic labels are not concrete — even with suffixes', () => {
        expect(hasConcreteLabel('Open Item')).toBe(false);
        expect(hasConcreteLabel('OPEN ITEM')).toBe(false);
        expect(hasConcreteLabel('Open Document')).toBe(false);
        expect(hasConcreteLabel('Open Draft')).toBe(false);
        expect(hasConcreteLabel('Open Item: packet')).toBe(false);
    });

    it('concrete labels pass', () => {
        expect(hasConcreteLabel('Open Draft: Pre-Action Demand Letter')).toBe(true);
        expect(hasConcreteLabel('View Web Results')).toBe(true);
        expect(hasConcreteLabel('Resume Drafting')).toBe(true);
        expect(hasConcreteLabel('')).toBe(false);
        expect(hasConcreteLabel(undefined)).toBe(false);
    });
});
