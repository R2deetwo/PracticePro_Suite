/**
 * receiptIdentity — the pure receipt-identity and duplicate rules.
 *
 * WHY THIS EXISTS (the P0 financial-integrity incident, 2026-12-19):
 *   Peter Furlong received two Minimum Vend receipts for January 2026
 *   (RC-520152-4 + RC-537025-4) because the Quick Payment Drawer minted
 *   receipt numbers client-side from `Date.now()` and the only duplicate
 *   guard was a stale React snapshot (`!updated.receiptNumber`). Receipt
 *   numbers are now minted SERVER-SIDE from a per-firm financial counter,
 *   and the duplicate decision is made against durable state via a
 *   deterministic idempotency key — never against component state.
 *
 * This module is PURE (no Convex imports) so the backend mutation
 * (convex/receipts.ts), the frontend callers and the vitest contract
 * tests all execute the exact same rules.
 */

// ─── Receipt lifecycle ──────────────────────────────────────────────────────

/** Accounting-grade lifecycle states (brief §6). No delete path exists. */
export type ReceiptStatus = 'ISSUED' | 'VOID' | 'SUPERSEDED' | 'REVERSED';

/** Only an ISSUED receipt is live money documentation. */
export const ACTIVE_RECEIPT_STATUSES: readonly ReceiptStatus[] = ['ISSUED'];

export function isActiveReceipt(status: string | undefined): boolean {
    return status === 'ISSUED';
}

/** Lifecycle transition guard — used by void/reissue paths and their tests. */
export type ReceiptAction = 'void' | 'reissue' | 'reverse';
const ALLOWED_TRANSITIONS: Record<ReceiptAction, ReceiptStatus[]> = {
    void: ['ISSUED'],                 // ISSUED → VOID (reason required)
    reissue: ['VOID', 'SUPERSEDED'],  // authorised correction of a non-live receipt
    reverse: ['ISSUED'],              // ISSUED → REVERSED (payment reversal)
};

export function canTransition(current: ReceiptStatus, action: ReceiptAction): boolean {
    return ALLOWED_TRANSITIONS[action].includes(current);
}

export const NEXT_STATUS: Record<ReceiptAction, ReceiptStatus> = {
    void: 'VOID',
    reissue: 'SUPERSEDED',
    reverse: 'REVERSED',
};

// ─── The counter scope ──────────────────────────────────────────────────────

/**
 * financial_counters scope for portal SC/MV receipts. Server-side
 * read-modify-write inside the issuance transaction — sequential AND unique
 * per firm by construction (same mechanism as rent's `receipts` scope).
 */
export const RECEIPT_COUNTER_SCOPE = 'portal_receipts';

/**
 * Server-side receipt number format: RC-{seq:6}-{anchorPeriodIndex}.
 * Zero-padded sequence keeps it visually distinct from the legacy
 * client-minted `RC-{epoch:last6}-{index}` numbers.
 */
export function formatReceiptNumber(sequence: number, anchorIndex: number): string {
    return `RC-${String(sequence).padStart(6, '0')}-${anchorIndex}`;
}

// ─── Idempotency keys ───────────────────────────────────────────────────────

export interface IdempotencyKeyInput {
    firmId: string;
    propertyId: string;
    /** 'SC' | 'MV' (stored as given). */
    chargeType: string;
    /** Billing-period indexes covered by THIS payment (advance = N indexes). */
    periodIndexes: number[];
    /** 'auto' = payment-status flow; 'manual' = ReceiptModal issuance. */
    channel: 'auto' | 'manual';
}

/**
 * THE stable identity of one issuance operation (brief §4): same operation
 * retried/clicked again/replayed → the SAME key → the backend returns the
 * original receipt instead of creating a second one. Two legitimate
 * separate payments never share a key (different period set, or explicit
 * clientRequestId for a genuinely additional receipt).
 */
export function deriveReceiptIdempotencyKey(input: IdempotencyKeyInput): string {
    if (!input.firmId || !input.propertyId || !input.chargeType) {
        throw new Error('firmId, propertyId and chargeType are required for receipt identity.');
    }
    const indexes = [...new Set(input.periodIndexes.map(Number).filter((n) => Number.isFinite(n)))].sort((a, b) => a - b);
    if (indexes.length === 0) throw new Error('At least one billing-period index is required.');
    const base = `receipt:${input.firmId}:${input.propertyId}:${input.chargeType}`;
    if (indexes.length === 1) {
        return input.channel === 'manual' ? `${base}:${indexes[0]}:manual` : `${base}:${indexes[0]}`;
    }
    // Advance payment covering a contiguous range — one key for the range,
    // so replaying the advance issues ONE receipt, never N+1.
    const first = indexes[0];
    const last = indexes[indexes.length - 1];
    return `${base}:advance:${first}-${last}:${indexes.length}`;
}

// ─── Duplicate decision ─────────────────────────────────────────────────────

export interface ActiveReceiptRef {
    receiptNumber: string;
    status: ReceiptStatus;
    receiptId?: string;
}

export type IssuanceDecision = 'return-existing' | 'issue-new' | 'refuse-active-exists';

export interface IssuanceDecisionInput {
    /** Receipt found by the exact idempotency key (same operation replayed). */
    exactReplay?: ActiveReceiptRef | null;
    /** An ACTIVE receipt already covers this payment/period. */
    activeReceiptForPayment?: ActiveReceiptRef | null;
    /** Authorised correction: supersede the existing receipt with a new one. */
    supersedeReason?: string;
    /** Legitimate additional receipt for a different payment (linked below). */
    additionalReason?: string;
}

/**
 * The duplicate rules (brief §4) in one pure function:
 *  - same operation replayed (retry, double-click, second tab) → return the
 *    original receipt, never a second document;
 *  - a DIFFERENT payment for a period that already has an active receipt is
 *    refused unless the caller authorised it (supersede with reason, or an
 *    explicitly linked additional receipt) — legitimate top-ups, advance
 *    coverage and corrections stay supported;
 *  - a voided/reversed exact replay is a new operation → issue-new.
 */
export function decideIssuance(input: IssuanceDecisionInput): IssuanceDecision {
    const replay = input.exactReplay;
    if (replay) {
        return isActiveReceipt(replay.status) ? 'return-existing' : 'issue-new';
    }
    if (input.activeReceiptForPayment) {
        if (input.supersedeReason && input.supersedeReason.trim()) return 'issue-new';
        if (input.additionalReason && input.additionalReason.trim()) return 'issue-new';
        return 'refuse-active-exists';
    }
    return 'issue-new';
}

// ─── Notification copy (brief §8) ───────────────────────────────────────────

/**
 * The staff-facing receipt notification. One issuance = ONE logical
 * notification per recipient. NO sender prefix — the body identifies the
 * event itself.
 *   Title: "Receipt issued"
 *   Body:  "January 2026 Minimum Vend receipt (RC-520152-4) — ₦40,000."
 */
export function buildReceiptNotification(args: {
    billingPeriod: string;
    chargeTypeLabel: string;
    receiptNumber: string;
    amount: number;
}): { title: string; message: string } {
    const money = `₦${Math.round(args.amount).toLocaleString('en-NG')}`;
    return {
        title: 'Receipt issued',
        message: `${args.billingPeriod} ${args.chargeTypeLabel} receipt (${args.receiptNumber}) — ${money}.`,
    };
}
