/**
 * receipt-audit-classifier.cjs — pure R1–R5 classification for the
 * read-only duplicate-receipt audit.
 *
 * Extracted from scripts/audit-receipts.mjs (2026-12-25) so the exact same
 * logic can be exercised against a local fixture without a production
 * connection. The production script remains the only caller that touches
 * Convex; this module never reads env, fs or network.
 *
 * CLASSIFICATION (docs/financial/RECEIPT_DUPLICATION_REMEDIATION.md §3):
 *   R1 — ≥2 DISTINCT RC- numbers delivered into the SAME portal conversation.
 *   R2 — one RC- number delivered in MORE THAN ONE portal message.
 *   R3 — an RC- number quoted by ≥2 notification rows with ≥1 still UNREAD.
 *   R4 — RC- numbers present in portal messages but stamped on NO period row.
 *   R5 — period rows stamped with an RC- number that has no portal delivery.
 *
 * Input shape (what the inline query returns):
 *   { stamps: [{receiptNumber, propertyId, unitName, rail, index}],
 *     messages: [{id, conversationId, createdAt, subject, receiptNumbers}],
 *     notifications: [{id, isRead, createdAt, receiptNumbers}] }
 */

'use strict';

function classifyReceiptData(data) {
    const stamps = Array.isArray(data?.stamps) ? data.stamps : [];
    const messages = Array.isArray(data?.messages) ? data.messages : [];
    const notifications = Array.isArray(data?.notifications) ? data.notifications : [];

    const stampIndex = new Map(); // receiptNumber → stamp (single-valued per row)
    for (const s of stamps) {
        if (!stampIndex.has(s.receiptNumber)) stampIndex.set(s.receiptNumber, s);
    }

    const deliveries = new Map(); // receiptNumber → [{messageId, conversationId, createdAt, subject}]
    for (const m of messages) {
        for (const num of m.receiptNumbers || []) {
            if (!deliveries.has(num)) deliveries.set(num, []);
            deliveries.get(num).push({
                messageId: m.id,
                conversationId: m.conversationId,
                createdAt: m.createdAt,
                subject: m.subject,
            });
        }
    }

    const rows = [];
    for (const [number, msgs] of deliveries) {
        const distinctMsgIds = [...new Set(msgs.map((d) => d.messageId))];
        rows.push({
            receiptNumber: number,
            deliveredMessageCount: distinctMsgIds.length,
            deliveredButNotPersisted: !stampIndex.has(number),
            stamp: stampIndex.get(number) || null,
            messageIds: distinctMsgIds.slice(0, 10),
            conversations: [...new Set(msgs.map((d) => d.conversationId))],
            latestDeliveryAt: Math.max(...msgs.map((d) => d.createdAt || 0)),
        });
    }

    const duplicateDeliveries = rows.filter((r) => r.deliveredMessageCount > 1); // R2 surface
    const deliveredButNotPersisted = rows.filter((r) => r.deliveredButNotPersisted); // R4 surface
    const stampedButNeverDelivered = [...stampIndex.values()]
        .filter((s) => !deliveries.has(s.receiptNumber))
        .map((s) => ({ ...s, deliveredMessageCount: 0 })); // R5 surface

    // R1 — conversation groups with ≥2 distinct delivered numbers (the
    // Peter Furlong family). Unstamped groups are flagged 'unstamped' evidence.
    const conversationGroups = new Map(); // conversationId → { numbers:Set, messageIds:Set }
    for (const [number, msgs] of deliveries) {
        for (const d of msgs) {
            if (!d.conversationId) continue;
            if (!conversationGroups.has(d.conversationId)) {
                conversationGroups.set(d.conversationId, { numbers: new Set(), messageIds: new Set() });
            }
            const g = conversationGroups.get(d.conversationId);
            g.numbers.add(number);
            g.messageIds.add(d.messageId);
        }
    }
    const r1Groups = [...conversationGroups.entries()]
        .filter(([, g]) => g.numbers.size >= 2)
        .map(([conversationId, g]) => ({
            conversationId,
            receiptNumbers: [...g.numbers],
            messageIds: [...g.messageIds].slice(0, 10),
        }));

    // R3 — RC numbers quoted by ≥2 notification rows with ≥1 still unread.
    const notifByNumber = new Map(); // receiptNumber → [{id, isRead, createdAt}]
    for (const n of notifications) {
        for (const num of n.receiptNumbers || []) {
            if (!notifByNumber.has(num)) notifByNumber.set(num, []);
            notifByNumber.get(num).push({ id: n.id, isRead: n.isRead, createdAt: n.createdAt });
        }
    }
    const r3Groups = [...notifByNumber.entries()]
        .filter(([, ns]) => ns.length >= 2)
        .map(([number, ns]) => ({
            receiptNumber: number,
            notificationCount: ns.length,
            unreadCount: ns.filter((n) => !n.isRead).length,
            notificationIds: ns.slice(0, 10).map((n) => n.id),
        }));
    const r3Actionable = r3Groups.filter((g) => g.unreadCount > 0);

    const counts = {
        R1_duplicatePairs: r1Groups.length,
        R2_retryDuplicatedDeliveries: duplicateDeliveries.length,
        R3_duplicateNotificationNumbers_actionable: r3Actionable.length,
        R4_deliveredButNotPersisted: deliveredButNotPersisted.length,
        R5_stampedButNeverDelivered: stampedButNeverDelivered.length,
    };

    return {
        counts,
        r1Groups,
        r3Actionable,
        duplicateDeliveries,
        r3Groups,
        deliveredButNotPersisted,
        stampedButNeverDelivered,
    };
}

module.exports = { classifyReceiptData };
