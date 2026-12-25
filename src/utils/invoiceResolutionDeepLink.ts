/**
 * Invoice-resolution deep link (brief §1.4).
 *
 * THE CONTRACT
 * ------------
 * A resolution drawer is addressable:
 *
 *     /billing?billingTab=invoices&resolve=INVOICE_ID
 *
 * It used to be restorable only from transient React history context, which
 * meant a browser refresh (or a direct link from an email/another tab) lost
 * the drawer entirely. The URL is now the durable source of truth; history
 * context remains supported for in-app navigation so existing deep links and
 * the Attention Centre keep working.
 *
 * Rules enforced here (and asserted in tests):
 *   • `resolve` is only ever applied to the invoice list, and only after the
 *     target has been validated against the ACTIVE FIRM's invoice records —
 *     a foreign or deleted id must not open a drawer, and must not leave a
 *     broken URL behind.
 *   • Closing the drawer removes `resolve` while PRESERVING `billingTab` (and
 *     every other parameter), so the user stays on the Accounts tab they were
 *     on.
 *   • The pre-existing `?billingTab=` / `?tab=` convention is untouched.
 */

export const RESOLVE_PARAM = 'resolve';

/** The supported Accounts tab ids (kept in lockstep with BillingView). */
export const ACCOUNTS_TAB_IDS = [
    'overview', 'invoices', 'revenue', 'payments', 'inbox',
    'reconcile', 'reports', 'recovery', 'monitor', 'trust', 'tax',
] as const;

export type AccountsTabId = typeof ACCOUNTS_TAB_IDS[number];

/** Read the `resolve` invoice id from a query string. */
export const readResolveParam = (search: string): string | null => {
    try {
        const raw = new URLSearchParams(search).get(RESOLVE_PARAM);
        const id = raw ? raw.trim() : '';
        return id.length > 0 ? id : null;
    } catch {
        return null;
    }
};

/**
 * Return the query string with `resolve` set to `invoiceId`, or removed when
 * `invoiceId` is null. Every other parameter is preserved.
 */
export const withResolveParam = (search: string, invoiceId: string | null): string => {
    try {
        const params = new URLSearchParams(search);
        if (invoiceId) params.set(RESOLVE_PARAM, invoiceId);
        else params.delete(RESOLVE_PARAM);
        const serialized = params.toString();
        return serialized ? `?${serialized}` : '';
    } catch {
        return search;
    }
};

/**
 * Validate a resolution target against the active firm's invoice records.
 *
 * A target is valid only when the invoice exists AND belongs to the active
 * firm. Existence alone is not enough: the invoice list is firm-scoped in
 * practice, but an explicit firm check keeps the drawer from ever mounting
 * for a record the caller is not entitled to see (brief §1.3).
 */
export const resolveTargetIsValid = (
    invoiceId: string | null | undefined,
    invoices: ReadonlyArray<{ id: string; firmId?: string }> | null | undefined,
    firmId: string | null | undefined,
): boolean => {
    if (!invoiceId || !invoices || !firmId) return false;
    const match = invoices.find((invoice) => String(invoice.id) === String(invoiceId));
    if (!match) return false;
    // An invoice row without a firmId cannot be proven to belong to the firm.
    return String(match.firmId ?? '') === String(firmId);
};

/**
 * The Accounts tab to land on for a given requested tab + product default.
 * Unknown, removed or stale values fall back to the product-specific default
 * instead of rendering an empty screen (brief §1.4).
 */
export const resolveAccountsTab = (
    requested: string | null | undefined,
    productDefault: AccountsTabId,
): AccountsTabId => {
    if (requested && (ACCOUNTS_TAB_IDS as readonly string[]).includes(requested)) {
        return requested as AccountsTabId;
    }
    return productDefault;
};
