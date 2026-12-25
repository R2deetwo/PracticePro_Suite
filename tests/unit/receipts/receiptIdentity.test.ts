/**
 * receiptIdentity.test.ts — P0 financial-integrity regression contract
 * (2026-12-19 incident: Peter Furlong received two Minimum Vend receipts
 * for January 2026 — RC-520152-4 + RC-537025-4 — because receipt numbers
 * were minted client-side from Date.now() and the only duplicate guard was
 * a stale React snapshot).
 *
 * Pins:
 *  1. The pure identity rules (src/utils/receiptIdentity.ts): stable
 *     idempotency keys, duplicate decisions, lifecycle transitions.
 *  2. The message copy (receiptDelivery + notification builders): brief §8
 *     preferred grammar, no sender prefixes.
 *  3. Source-level invariants: NO component mints an authoritative receipt
 *     number any more; both issuance paths call the ONE backend operation;
 *     the backend mints numbers from financial_counters and audits issuance.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
    deriveReceiptIdempotencyKey,
    decideIssuance,
    formatReceiptNumber,
    canTransition,
    NEXT_STATUS,
    isActiveReceipt,
    RECEIPT_COUNTER_SCOPE,
    buildReceiptNotification,
    type ActiveReceiptRef,
} from '../../../src/utils/receiptIdentity';
import { buildReceiptContent, buildReceiptLogArgs, upsertReceiptNumber } from '../../../src/utils/receiptDelivery';

const repoRoot = resolve(__dirname, '../../..');
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');
const serviceChargeBarsSrc = read('src/components/details/ServiceChargeBars.tsx');
const receiptModalSrc = read('src/components/modals/ReceiptModal.tsx');
const receiptsBackendSrc = read('convex/receipts.ts');
const portalsBackendSrc = read('convex/portals.ts');
const schemaSrc = read('convex/schema.ts');

const KEY_BASE = { firmId: 'firm1', propertyId: 'prop1', chargeType: 'MV' };

/* ── 1. identity rules ─────────────────────────────────────────────────── */

describe('deriveReceiptIdempotencyKey — one payment, one stable identity', () => {
    it('a double-click / rapid tap / retried request derives the SAME key', () => {
        const a = deriveReceiptIdempotencyKey({ ...KEY_BASE, periodIndexes: [4], channel: 'auto' });
        const b = deriveReceiptIdempotencyKey({ ...KEY_BASE, periodIndexes: [4], channel: 'auto' });
        expect(a).toBe(b);
        expect(a).toBe('receipt:firm1:prop1:MV:4');
    });

    it('the key carries NO timestamp — two clicks milliseconds apart stay one operation', () => {
        const a = deriveReceiptIdempotencyKey({ ...KEY_BASE, periodIndexes: [4], channel: 'auto' });
        // the legacy client-minted format was RC-{Date.now():last6} — the key
        // must never vary with the clock
        expect(a).not.toMatch(/\d{6}/);
    });

    it('a different billing period is a different operation', () => {
        const jan = deriveReceiptIdempotencyKey({ ...KEY_BASE, periodIndexes: [4], channel: 'auto' });
        const feb = deriveReceiptIdempotencyKey({ ...KEY_BASE, periodIndexes: [5], channel: 'auto' });
        expect(jan).not.toBe(feb);
    });

    it('an advance payment covering N cycles has ONE range key — replay issues ONE receipt', () => {
        const key = deriveReceiptIdempotencyKey({ ...KEY_BASE, periodIndexes: [4, 5, 6, 7, 8, 9], channel: 'auto' });
        const replay = deriveReceiptIdempotencyKey({ ...KEY_BASE, periodIndexes: [9, 4, 6, 5, 8, 7], channel: 'auto' });
        expect(key).toBe(replay);
        expect(key).toBe('receipt:firm1:prop1:MV:advance:4-9:6');
    });

    it('manual and auto issuance of the same period use distinct operation keys', () => {
        const auto = deriveReceiptIdempotencyKey({ ...KEY_BASE, periodIndexes: [4], channel: 'auto' });
        const manual = deriveReceiptIdempotencyKey({ ...KEY_BASE, periodIndexes: [4], channel: 'manual' });
        expect(auto).not.toBe(manual);
    });

    it('rejects operations without a period or firm identity', () => {
        expect(() => deriveReceiptIdempotencyKey({ ...KEY_BASE, periodIndexes: [], channel: 'auto' })).toThrow();
        expect(() => deriveReceiptIdempotencyKey({ firmId: '', propertyId: 'p', chargeType: 'MV', periodIndexes: [1], channel: 'auto' })).toThrow();
    });
});

describe('decideIssuance — the duplicate rules (brief §4)', () => {
    const active: ActiveReceiptRef = { receiptNumber: 'RC-000001-4', status: 'ISSUED', receiptId: 'r1' };
    const voided: ActiveReceiptRef = { receiptNumber: 'RC-000001-4', status: 'VOID', receiptId: 'r1' };

    it('a repeated identical issuance request returns the ORIGINAL receipt', () => {
        expect(decideIssuance({ exactReplay: active })).toBe('return-existing');
    });

    it('a replay of a VOIDED receipt is a new operation (authorised reissue path)', () => {
        expect(decideIssuance({ exactReplay: voided })).toBe('issue-new');
    });

    it('an active receipt for the payment blocks a plain duplicate issuance', () => {
        expect(decideIssuance({ activeReceiptForPayment: active })).toBe('refuse-active-exists');
    });

    it('an authorised supersede (reason given) may replace the receipt', () => {
        expect(decideIssuance({ activeReceiptForPayment: active, supersedeReason: 'wrong amount printed' })).toBe('issue-new');
    });

    it('a legitimate additional payment may carry a linked additional receipt', () => {
        expect(decideIssuance({ activeReceiptForPayment: active, additionalReason: 'second payment topped up on 05 Jan' })).toBe('issue-new');
    });

    it('blank authorisation strings do not unlock a duplicate', () => {
        expect(decideIssuance({ activeReceiptForPayment: active, supersedeReason: '   ' })).toBe('refuse-active-exists');
        expect(decideIssuance({ activeReceiptForPayment: active, additionalReason: '' })).toBe('refuse-active-exists');
    });

    it('no prior receipt → issue-new', () => {
        expect(decideIssuance({})).toBe('issue-new');
    });
});

describe('receipt lifecycle (brief §6) — no silent deletes', () => {
    it('only an ISSUED receipt can be voided', () => {
        expect(canTransition('ISSUED', 'void')).toBe(true);
        expect(canTransition('VOID', 'void')).toBe(false);
        expect(canTransition('SUPERSEDED', 'void')).toBe(false);
        expect(canTransition('REVERSED', 'void')).toBe(false);
    });

    it('reissue applies to non-live receipts and marks the old one SUPERSEDED', () => {
        expect(canTransition('VOID', 'reissue')).toBe(true);
        expect(canTransition('ISSUED', 'reissue')).toBe(false);
        expect(NEXT_STATUS.reissue).toBe('SUPERSEDED');
        expect(NEXT_STATUS.void).toBe('VOID');
        expect(NEXT_STATUS.reverse).toBe('REVERSED');
    });

    it('isActiveReceipt treats only ISSUED as live', () => {
        for (const s of ['ISSUED', 'VOID', 'SUPERSEDED', 'REVERSED']) {
            expect(isActiveReceipt(s)).toBe(s === 'ISSUED');
        }
    });
});

describe('server-side numbering', () => {
    it('counter scope is portal_receipts (financial_counters), distinct from rent receipts', () => {
        expect(RECEIPT_COUNTER_SCOPE).toBe('portal_receipts');
    });

    it('numbers are zero-padded and carry the anchor period — visually distinct from legacy epoch numbers', () => {
        expect(formatReceiptNumber(1, 4)).toBe('RC-000001-4');
        expect(formatReceiptNumber(123456, 11)).toBe('RC-123456-11');
    });
});

/* ── 2. copy contracts (brief §8) ──────────────────────────────────────── */

describe('receipt copy — the preferred grammar, no sender prefixes', () => {
    it('resident portal message opens with the brief §8 preferred sentence', () => {
        const content = buildReceiptContent({
            receiptNumber: 'RC-520152-4',
            chargeTypeLabel: 'Minimum Vend',
            billingPeriod: 'January 2026',
            amountPaid: 40000,
            paymentDate: '2026-01-05',
            settlementMethod: 'Paid On Time',
            autoGenerated: true,
        });
        expect(content.startsWith('Your January 2026 Minimum Vend receipt (RC-520152-4) for ₦40,000 has been issued.')).toBe(true);
        expect(content).toContain('Receipt No: RC-520152-4');
    });

    it('staff notification: title "Receipt issued", body carries period + number + amount — no sender prefix', () => {
        const note = buildReceiptNotification({
            billingPeriod: 'January 2026',
            chargeTypeLabel: 'Minimum Vend',
            receiptNumber: 'RC-520152-4',
            amount: 40000,
        });
        expect(note.title).toBe('Receipt issued');
        expect(note.message).toBe('January 2026 Minimum Vend receipt (RC-520152-4) — ₦40,000.');
        expect(note.message).not.toMatch(/sent:/);
    });

    it('automation log keeps the valid payment_receipt literal (the 2026-09-12 validator contract)', () => {
        const args = buildReceiptLogArgs({
            receiptNumber: 'RC-520152-4', chargeTypeLabel: 'Minimum Vend', billingPeriod: 'January 2026',
            tenantName: 'Peter Furlong', amountPaid: 40000, settlementMethod: 'Paid On Time',
            firmId: 'f1', senderName: 'PM',
        });
        expect(args.messageType).toBe('payment_receipt');
    });
});

describe('upsertReceiptNumber — server-number local sync', () => {
    it('updates an existing row and preserves siblings', () => {
        const rows: any[] = [{ index: 1, status: 'paid' }, { index: 4, status: 'paid', receiptNumber: 'RC-OLD-4' }];
        const next = upsertReceiptNumber(rows, 4, 'RC-000001-4');
        expect((next.find(r => r.index === 4) as any)!.receiptNumber).toBe('RC-000001-4');
        expect((next.find(r => r.index === 1) as any)!.receiptNumber).toBeUndefined();
        expect(next).toHaveLength(2);
    });

    it('appends when the mark was not persisted yet', () => {
        const next = upsertReceiptNumber([], 4, 'RC-000001-4');
        expect(next).toEqual([{ index: 4, receiptNumber: 'RC-000001-4' }]);
    });
});

/* ── 3. source-level invariants ────────────────────────────────────────── */

describe('source invariants — the frontend never mints authoritative receipts', () => {
    it('NO component generates RC- numbers from Date.now() any more', () => {
        for (const [name, src] of [
            ['ServiceChargeBars.tsx', serviceChargeBarsSrc],
            ['ReceiptModal.tsx', receiptModalSrc],
        ] as const) {
            expect(src, `${name} must not mint RC- numbers`).not.toMatch(/`RC-\$\{Date\.now/);
        }
    });

    it('neither issuance path delivers via sendPortalMessage any more (the backend does, in-transaction)', () => {
        expect(serviceChargeBarsSrc).not.toContain('sendPortalMessage');
        expect(receiptModalSrc).not.toContain('sendPortalMessage');
    });

    it('both paths call the ONE backend operation (api.receipts.issueReceipt)', () => {
        expect(serviceChargeBarsSrc).toContain('api.receipts.issueReceipt');
        expect(receiptModalSrc).toContain('api.receipts.issueReceipt');
    });

    it('the auto path marks channel "auto", the manual path channel "manual"', () => {
        expect(serviceChargeBarsSrc).toMatch(/channel:\s*'auto'/);
        expect(receiptModalSrc).toMatch(/channel:\s*'manual'/);
    });

    it('the drawer locks the status controls while issuance is in flight', () => {
        expect(serviceChargeBarsSrc).toMatch(/issuingRef\.current = true/);
        expect(serviceChargeBarsSrc).toMatch(/disabled=\{issuing\}/);
    });

    it('ReceiptModal opens in VIEW mode when a receipt already exists (no re-issue)', () => {
        expect(receiptModalSrc).toMatch(/existingNumber/);
        expect(receiptModalSrc).toMatch(/View Issued Receipt/);
    });
});

describe('source invariants — the backend is the duplicate authority', () => {
    it('numbers are minted from the per-firm financial counter inside the transaction', () => {
        expect(receiptsBackendSrc).toContain('financial_counters');
        expect(receiptsBackendSrc).toContain('RECEIPT_COUNTER_SCOPE');
        expect(receiptsBackendSrc).toMatch(/withIndex\("by_idempotency"/);
    });

    it('an active receipt for the payment refuses plain duplicates with a structured error', () => {
        expect(receiptsBackendSrc).toContain('DUPLICATE_RECEIPT');
        expect(receiptsBackendSrc).toMatch(/activeCovering/);
    });

    it('issuance persists the registry row, stamps periods, delivers the portal message and audits in ONE handler', () => {
        expect(receiptsBackendSrc).toContain('ctx.db.insert("receipts"');
        expect(receiptsBackendSrc).toContain('ctx.db.insert("portal_messages"');
        expect(receiptsBackendSrc).toContain('ctx.db.insert("financial_audit_log"');
        expect(receiptsBackendSrc).toContain('upsertReceiptNumber(rows, idx, receiptNumber)');
    });

    it('receipt notifications carry the clean copy and are dispatched once per issuance', () => {
        expect(receiptsBackendSrc).toContain('buildReceiptNotification');
        expect(receiptsBackendSrc).toContain('dispatchPushToUsers');
    });

    it('the schema registers the receipts table with the idempotency index', () => {
        expect(schemaSrc).toMatch(/receipts: defineTable/);
        expect(schemaSrc).toMatch(/\.index\("by_idempotency", \["idempotencyKey"\]\)/);
        expect(schemaSrc).toMatch(/\.index\("by_receipt_number", \["receiptNumber"\]\)/);
    });

    it('staff-origin portal messages no longer self-notify the admin bell', () => {
        expect(portalsBackendSrc).toMatch(/if \(!isAdminMessage\) \{\s*\n\s*try \{\s*\n\s*const isSentryRequest/);
        expect(portalsBackendSrc).toContain('P0 notification-dedup fix');
    });
});
