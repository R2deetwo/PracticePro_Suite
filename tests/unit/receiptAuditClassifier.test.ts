// @ts-nocheck — the classifier is CommonJS (scripts/lib); vitest interops it.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { classifyReceiptData } = require('../../scripts/lib/receipt-audit-classifier.cjs');

const fixture = JSON.parse(readFileSync('tests/fixtures/receipt-audit/sample.json', 'utf8'));

describe('receipt audit classifier (R1–R5) — synthetic fixture', () => {
    const result = classifyReceiptData(fixture);

    it('counts each classification exactly', () => {
        expect(result.counts).toEqual({
            R1_duplicatePairs: 1,
            R2_retryDuplicatedDeliveries: 1,
            R3_duplicateNotificationNumbers_actionable: 1,
            R4_deliveredButNotPersisted: 1,
            R5_stampedButNeverDelivered: 1,
        });
    });

    it('groups two distinct receipt numbers delivered into one conversation (R1)', () => {
        expect(result.r1Groups).toHaveLength(1);
        expect(result.r1Groups[0].conversationId).toBe('conv-1');
        expect(result.r1Groups[0].receiptNumbers.sort()).toEqual(['RC-100001-1', 'RC-100002-1']);
    });

    it('detects one receipt number delivered in more than one message (R2)', () => {
        expect(result.duplicateDeliveries).toHaveLength(1);
        expect(result.duplicateDeliveries[0].receiptNumber).toBe('RC-100003-2');
        expect(result.duplicateDeliveries[0].deliveredMessageCount).toBe(2);
    });

    it('flags duplicate notifications only when at least one is unread (R3)', () => {
        expect(result.r3Groups).toHaveLength(2);
        const actionable = result.r3Groups.filter((g) => g.unreadCount > 0);
        expect(actionable).toHaveLength(1);
        expect(actionable[0].receiptNumber).toBe('RC-100003-2');
    });

    it('detects a delivered receipt with no period stamp (R4)', () => {
        expect(result.deliveredButNotPersisted).toHaveLength(1);
        expect(result.deliveredButNotPersisted[0].receiptNumber).toBe('RC-100004-9');
    });

    it('detects a period stamp with no portal delivery (R5)', () => {
        expect(result.stampedButNeverDelivered).toHaveLength(1);
        expect(result.stampedButNeverDelivered[0].receiptNumber).toBe('RC-100005-3');
        expect(result.stampedButNeverDelivered[0].deliveredMessageCount).toBe(0);
    });

    it('does not flag a normal delivered-and-stamped receipt', () => {
        const normal = 'RC-100006-4';
        expect(result.duplicateDeliveries.find((r) => r.receiptNumber === normal)).toBeUndefined();
        expect(result.deliveredButNotPersisted.find((r) => r.receiptNumber === normal)).toBeUndefined();
        expect(result.stampedButNeverDelivered.find((r) => r.receiptNumber === normal)).toBeUndefined();
    });

    it('is pure — classifying twice returns equal results', () => {
        expect(classifyReceiptData(fixture)).toEqual(result);
    });

    it('handles empty input without throwing', () => {
        expect(classifyReceiptData({}).counts).toEqual({
            R1_duplicatePairs: 0,
            R2_retryDuplicatedDeliveries: 0,
            R3_duplicateNotificationNumbers_actionable: 0,
            R4_deliveredButNotPersisted: 0,
            R5_stampedButNeverDelivered: 0,
        });
    });
});
