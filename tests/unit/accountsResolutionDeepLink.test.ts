/**
 * Invoice-resolution deep link + Accounts tab contract (brief §1.4, §7-B).
 *
 * The resolution drawer used to be restorable only from transient React
 * history context, so a browser refresh lost it. The URL is now the durable
 * source of truth, and the target is validated against the active firm's
 * invoices before the drawer may mount.
 */
import { describe, it, expect } from 'vitest';
import {
    readResolveParam,
    withResolveParam,
    resolveTargetIsValid,
    resolveAccountsTab,
    RESOLVE_PARAM,
} from '../../src/utils/invoiceResolutionDeepLink';

describe('readResolveParam', () => {
    it('reads the resolve invoice id', () => {
        expect(readResolveParam('?billingTab=invoices&resolve=inv_123')).toBe('inv_123');
    });

    it('returns null when absent, empty or blank', () => {
        expect(readResolveParam('?billingTab=invoices')).toBeNull();
        expect(readResolveParam('?resolve=')).toBeNull();
        expect(readResolveParam('?resolve=%20%20')).toBeNull();
        expect(readResolveParam('')).toBeNull();
    });

    it('survives a malformed query string', () => {
        expect(readResolveParam('%%%' + RESOLVE_PARAM + '=x')).toBeNull();
    });
});

describe('withResolveParam', () => {
    it('adds resolve while preserving the Accounts tab', () => {
        expect(withResolveParam('?billingTab=invoices', 'inv_1')).toBe('?billingTab=invoices&resolve=inv_1');
    });

    it('closing removes resolve and KEEPS billingTab (brief §1.4)', () => {
        const closed = withResolveParam('?billingTab=invoices&resolve=inv_1', null);
        expect(closed).not.toContain('resolve=');
        expect(closed).toContain('billingTab=invoices');
    });

    it('preserves unrelated parameters', () => {
        const next = withResolveParam('?billingTab=invoices&highlight=abc&resolve=x', null);
        expect(next).toContain('highlight=abc');
        expect(next).not.toContain('resolve=');
    });

    it('returns an empty string when nothing remains', () => {
        expect(withResolveParam('?resolve=x', null)).toBe('');
    });
});

describe('resolveTargetIsValid — cross-firm and stale targets are rejected', () => {
    const invoices = [
        { id: 'inv_1', firmId: 'firm_A' },
        { id: 'inv_2', firmId: 'firm_B' },
    ];

    it('accepts an invoice that belongs to the active firm', () => {
        expect(resolveTargetIsValid('inv_1', invoices, 'firm_A')).toBe(true);
    });

    it('rejects another firm\'s invoice', () => {
        expect(resolveTargetIsValid('inv_2', invoices, 'firm_A')).toBe(false);
    });

    it('rejects an id that is not in the firm\'s records (deleted / voided away)', () => {
        expect(resolveTargetIsValid('inv_gone', invoices, 'firm_A')).toBe(false);
    });

    it('rejects when there is no firm id to check against', () => {
        expect(resolveTargetIsValid('inv_1', invoices, '')).toBe(false);
        expect(resolveTargetIsValid('inv_1', invoices, null)).toBe(false);
    });

    it('rejects a row that carries no firm id (cannot be proven to belong)', () => {
        expect(resolveTargetIsValid('inv_x', [{ id: 'inv_x' }], 'firm_A')).toBe(false);
    });

    it('rejects an empty request', () => {
        expect(resolveTargetIsValid('', invoices, 'firm_A')).toBe(false);
        expect(resolveTargetIsValid(null, invoices, 'firm_A')).toBe(false);
    });
});

describe('resolveAccountsTab — stale tab values fall back to the product default', () => {
    it('keeps a valid Accounts tab', () => {
        expect(resolveAccountsTab('invoices', 'overview')).toBe('invoices');
        expect(resolveAccountsTab('recovery', 'overview')).toBe('recovery');
    });

    it('falls back for removed, unknown and empty values', () => {
        expect(resolveAccountsTab('vacancies', 'invoices')).toBe('invoices');
        expect(resolveAccountsTab('nonsense', 'overview')).toBe('overview');
        expect(resolveAccountsTab(null, 'overview')).toBe('overview');
    });
});
