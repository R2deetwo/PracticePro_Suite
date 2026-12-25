/**
 * receipts — THE authoritative SC/MV portal receipt-issuance service
 * (P0 financial-integrity round, 2026-12-19).
 *
 * THE INCIDENT: Peter Furlong received two Minimum Vend receipts for
 * January 2026 (RC-520152-4 + RC-537025-4, ₦40,000 each) because the Quick
 * Payment Drawer minted receipt numbers client-side (`RC-{epoch:last6}-{idx}`)
 * and delivered the portal message BEFORE persisting the number — its only
 * duplicate guard was a stale React snapshot. Receipt numbers are now
 * minted HERE, server-side, from a per-firm financial counter, inside one
 * serializable transaction that also persists the registry row, stamps the
 * billing-period rows, delivers the portal message and writes the audit
 * trail. A replayed operation (double-click, rapid taps, second tab, stale
 * state, slow network, retried request) returns the ORIGINAL receipt.
 *
 * WHY ONE TRANSACTION: the previous pipeline (frontend: sendPortalMessage →
 * upsertReceiptNumber → onUpdate → logAutomation) could abort between steps,
 * leaving a delivered receipt that was never persisted, or a persisted
 * number with no delivery. Here the receipt, the stamp, the delivery and
 * the audit either all commit or none do.
 *
 * FRONTEND RULE: no component may mint an authoritative receipt number.
 * Callers receive the number back from issueReceipt.
 */
import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { requireStaffCaller } from "./callerAuth";
import { getOrCreateConversation } from "./portals";
import { buildReceiptContent } from "../src/utils/receiptDelivery";
import {
    deriveReceiptIdempotencyKey,
    decideIssuance,
    formatReceiptNumber,
    RECEIPT_COUNTER_SCOPE,
    buildReceiptNotification,
    canTransition,
    isActiveReceipt,
} from "../src/utils/receiptIdentity";

/* ─── helpers ───────────────────────────────────────────────────────────── */

/** Same resolution rule as sentry.requirePropertyAccess (custom id or Convex id). */
async function resolveProperty(ctx: any, propertyId: string) {
    let prop: any = null;
    if (propertyId) {
        prop = await ctx.db
            .query("properties")
            .withIndex("by_custom_id", (q: any) => q.eq("id", propertyId))
            .first();
        if (!prop) {
            try { prop = await ctx.db.get(propertyId as any) || null; } catch { prop = null; }
        }
    }
    if (!prop) throw new Error("Property not found");
    return prop;
}

/** Server-side twin of src/utils/receiptDelivery.upsertReceiptNumber. */
function upsertReceiptNumber(periods: any[], index: number, receiptNumber: string): any[] {
    const list = Array.isArray(periods) ? [...periods] : [];
    let found = false;
    const next = list.map((p: any) => {
        if (p && Number(p.index) === Number(index)) {
            found = true;
            return { ...p, receiptNumber };
        }
        return p;
    });
    if (!found) {
        next.push({ index, receiptNumber });
        next.sort((a: any, b: any) => (Number(a?.index) || 0) - (Number(b?.index) || 0));
    }
    return next;
}

/** Period rows that already carry a receipt number for the given rail. */
function stampedPeriods(rentalDetails: any, periodsKey: string): Array<{ index: number; receiptNumber: string }> {
    const rows = Array.isArray(rentalDetails?.[periodsKey]) ? rentalDetails[periodsKey] : [];
    return rows
        .filter((r: any) => r && Number.isFinite(Number(r.index)) && typeof r.receiptNumber === 'string' && r.receiptNumber.startsWith('RC-'))
        .map((r: any) => ({ index: Number(r.index), receiptNumber: String(r.receiptNumber) }));
}

/* ─── the one authoritative issuance operation ───────────────────────────── */

export const issueReceipt = mutation({
    args: {
        firmId: v.string(),
        sessionToken: v.optional(v.string()),
        userEmail: v.optional(v.string()),
        propertyId: v.string(),
        unitId: v.optional(v.string()),
        unitName: v.optional(v.string()),
        chargeType: v.string(),                 // 'SC' | 'MV'
        /** Billing-period indexes THIS payment covers (advance = N indexes). */
        periodIndexes: v.array(v.number()),
        anchorIndex: v.number(),
        amount: v.number(),
        billingPeriod: v.string(),
        settlementMethod: v.string(),
        paymentDate: v.string(),
        tenantName: v.optional(v.string()),
        tenantEmail: v.optional(v.string()),
        /** 'auto' = payment-status flow; 'manual' = ReceiptModal. */
        channel: v.union(v.literal("auto"), v.literal("manual")),
        /**
         * Stable client uuid for a GENUINELY ADDITIONAL receipt (a different
         * payment than one already receipted). Must be reused verbatim on
         * retries — the offline queue pattern. Absent = derived key.
         */
        clientRequestId: v.optional(v.string()),
        /** Authorised correction: supersede the active receipt (reason required). */
        supersedeReason: v.optional(v.string()),
        /** Linked additional receipt reason (why a second document is legitimate). */
        additionalReason: v.optional(v.string()),
        /** Payment transaction reference this receipt documents (optional). */
        linkedPaymentRef: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        const auth = await requireStaffCaller(ctx, {
            sessionToken: args.sessionToken,
            userEmail: args.userEmail,
            firmId: args.firmId,
        });

        if (!Number.isFinite(args.amount) || args.amount <= 0) {
            throw new Error("Receipt amount must be a positive number.");
        }
        const indexes = [...new Set(args.periodIndexes.map(Number))].filter((n) => Number.isFinite(n));
        if (indexes.length === 0) throw new Error("At least one billing-period index is required.");
        if (!indexes.includes(Number(args.anchorIndex))) {
            throw new Error("anchorIndex must be one of the covered periodIndexes.");
        }
        const chargeTypeLabel = args.chargeType === 'SC' ? 'Service Charge'
            : args.chargeType === 'MV' ? 'Minimum Vend'
            : args.chargeType;

        // ── 1. Resolve the property INSIDE the transaction (two concurrent
        //       issuances for the same property serialize here).
        const prop = await resolveProperty(ctx, args.propertyId);
        const periodsKey = args.chargeType === 'MV' ? 'mvPeriods' : 'scPeriods';

        // ── 2. IDEMPOTENCY — the stable identity of this operation.
        const baseKey = args.clientRequestId?.trim()
            ? `receipt:${args.firmId}:req:${args.clientRequestId.trim()}`
            : deriveReceiptIdempotencyKey({
                firmId: args.firmId,
                propertyId: args.propertyId,
                chargeType: args.chargeType,
                periodIndexes: indexes,
                channel: args.channel,
            });
        const keyRows = await ctx.db
            .query("receipts")
            .withIndex("by_idempotency", (q: any) => q.eq("idempotencyKey", baseKey))
            .take(50);
        const activeReplay = keyRows.find((r: any) => isActiveReceipt(r.status));

        // ── 3. ACTIVE-RECEIPT GUARD — one payment must not produce two live
        //       receipts (brief §4). An active receipt covering the anchor
        //       period on this rail blocks a plain duplicate issuance.
        const priorReceipts = await ctx.db
            .query("receipts")
            .withIndex("by_firm_property_charge", (q: any) =>
                q.eq("firmId", args.firmId).eq("propertyId", args.propertyId).eq("chargeType", args.chargeType))
            .take(500);
        const activeCovering = priorReceipts.find((r: any) =>
            isActiveReceipt(r.status) && r.periodIndexes?.some((i: number) => indexes.includes(Number(i))));

        const decision = decideIssuance({
            exactReplay: activeReplay
                ? { receiptNumber: activeReplay.receiptNumber, status: activeReplay.status, receiptId: String(activeReplay._id) }
                : null,
            activeReceiptForPayment: activeCovering
                ? { receiptNumber: activeCovering.receiptNumber, status: activeCovering.status, receiptId: String(activeCovering._id) }
                : null,
            supersedeReason: args.supersedeReason,
            additionalReason: args.additionalReason,
        });

        if (decision === 'return-existing' && activeReplay) {
            return {
                success: true,
                duplicate: true,
                receiptNumber: activeReplay.receiptNumber,
                receiptId: String(activeReplay._id),
                billingPeriod: activeReplay.billingPeriod,
                amount: activeReplay.amount,
            };
        }
        if (decision === 'refuse-active-exists' && activeCovering) {
            throw new Error(
                `DUPLICATE_RECEIPT: an active receipt (${activeCovering.receiptNumber}) already covers ${args.billingPeriod} ${chargeTypeLabel} for this unit. Use "View Receipt", or authorise a correction with supersedeReason / additionalReason.`
            );
        }

        // ── 4. Authorised correction: the replaced receipt leaves the live
        //       set as SUPERSEDED (history preserved, never deleted).
        let supersededReceiptId: string | undefined;
        if (decision === 'issue-new' && activeCovering && args.supersedeReason?.trim()) {
            await ctx.db.patch(activeCovering._id, { status: 'SUPERSEDED' } as any);
            supersededReceiptId = String(activeCovering._id);
        }

        // ── 5. SERVER-SIDE receipt number — per-firm sequential counter,
        //       read-modify-written inside this transaction (Convex's
        //       serializable isolation serializes concurrent issuances on
        //       the counter row; the loser retries and re-runs the
        //       idempotency checks above).
        const counter = await ctx.db
            .query("financial_counters")
            .withIndex("by_firm_scope", (q: any) => q.eq("firmId", args.firmId).eq("scope", RECEIPT_COUNTER_SCOPE))
            .first();
        const counterId: any = counter ? counter._id : await ctx.db.insert("financial_counters", {
            firmId: args.firmId, scope: RECEIPT_COUNTER_SCOPE, value: 0, updatedAt: Date.now(),
        });
        let sequence: number = counter ? counter.value + 1 : 1;
        await ctx.db.patch(counterId, { value: sequence, updatedAt: Date.now() });
        let receiptNumber = formatReceiptNumber(sequence, Number(args.anchorIndex));
        // Paranoia: the counter regime guarantees uniqueness; the legacy
        // client-minted numbers share the RC- namespace. If the number ever
        // collides, advance the counter until it does not.
        for (let guard = 0; guard < 20; guard++) {
            const clash = await ctx.db
                .query("receipts")
                .withIndex("by_receipt_number", (q: any) => q.eq("receiptNumber", receiptNumber))
                .first();
            if (!clash) break;
            sequence += 1;
            await ctx.db.patch(counterId, { value: sequence, updatedAt: Date.now() });
            receiptNumber = formatReceiptNumber(sequence, Number(args.anchorIndex));
        }

        // ── 6. Deliver to the resident's portal — SAME transaction, so a
        //       receipt and its delivery can never diverge. Mirrors the
        //       admin-origin path of portals.sendPortalMessage (thread
        //       keyed on the resident's portal user id).
        const now = Date.now();
        let effectiveParticipantId = args.tenantEmail || args.unitId || args.propertyId;
        let effectiveParticipantName = args.tenantName || args.unitName || 'Resident';
        let effectiveParticipantEmail = args.tenantEmail;
        let effectiveParticipantRole = 'Tenant';
        if (args.tenantEmail) {
            const portalUser: any = await ctx.db
                .query("users")
                .withIndex("by_email", (q: any) => q.eq("email", args.tenantEmail!.toLowerCase().trim()))
                .first();
            if (portalUser) {
                effectiveParticipantId = String(portalUser._id);
                effectiveParticipantName = portalUser.name || args.tenantName || 'Resident';
                effectiveParticipantEmail = portalUser.email || args.tenantEmail;
                effectiveParticipantRole = portalUser.role || 'Tenant';
            }
        }
        const conversation = await getOrCreateConversation(ctx, {
            firmId: args.firmId,
            participantId: String(effectiveParticipantId),
            participantName: effectiveParticipantName,
            participantEmail: effectiveParticipantEmail,
            participantRole: effectiveParticipantRole,
            propertyId: args.propertyId,
            unitId: args.unitId,
        });
        const content = buildReceiptContent({
            receiptNumber,
            chargeTypeLabel,
            billingPeriod: args.billingPeriod,
            amountPaid: args.amount,
            paymentDate: args.paymentDate,
            settlementMethod: args.settlementMethod,
            autoGenerated: args.channel === 'auto',
        });
        const messageId = await ctx.db.insert("portal_messages", {
            firmId: args.firmId,
            conversationId: String(conversation._id),
            senderId: String(auth._id || auth.id || args.userEmail || 'system'),
            senderName: auth.name || 'Property Manager',
            senderEmail: (auth as any).email,
            senderRole: 'Admin',
            subject: `Receipt ${receiptNumber} — ${chargeTypeLabel} (${args.billingPeriod})`,
            content,
            attachments: [],
            attachmentNames: [],
            propertyId: args.propertyId,
            unitId: args.unitId,
            status: 'unread',
            isRead: false,
            createdAt: now,
            updatedAt: now,
        });
        await ctx.db.patch(conversation._id, {
            lastMessageAt: now,
            lastMessagePreview: content.substring(0, 80),
            lastMessageBy: 'admin',
            lastMessageIsAutomation: false,
            unreadByParticipant: (conversation.unreadByParticipant || 0) + 1,
            updatedAt: now,
        } as any);

        // ── 7. Persist the registry row.
        const receiptId = await ctx.db.insert("receipts", {
            firmId: args.firmId,
            propertyId: args.propertyId,
            unitId: args.unitId,
            unitName: args.unitName,
            chargeType: args.chargeType,
            chargeTypeLabel,
            billingPeriod: args.billingPeriod,
            periodIndexes: indexes,
            anchorIndex: Number(args.anchorIndex),
            amount: args.amount,
            settlementMethod: args.settlementMethod,
            paymentDate: args.paymentDate,
            receiptNumber,
            idempotencyKey: keyRows.length > 0 ? `${baseKey}#${keyRows.length + 1}` : baseKey,
            clientRequestId: args.clientRequestId,
            status: 'ISSUED',
            issuedBy: auth.name,
            issuedByEmail: (auth as any).email || args.userEmail,
            channel: args.channel,
            portalMessageId: String(messageId),
            conversationId: String(conversation._id),
            replacesReceiptId: supersededReceiptId,
            linkedPaymentRef: args.linkedPaymentRef,
            additionalReason: args.additionalReason,
        } as any);
        if (supersededReceiptId) {
            await ctx.db.patch(supersededReceiptId as any, { replacedByReceiptId: String(receiptId) } as any);
        }

        // ── 8. Stamp the billing-period rows (server-side, same txn).
        const rentalDetails = { ...((prop as any).rentalDetails || {}) };
        let rows = Array.isArray(rentalDetails[periodsKey]) ? [...rentalDetails[periodsKey]] : [];
        for (const idx of indexes) {
            rows = upsertReceiptNumber(rows, idx, receiptNumber);
        }
        rentalDetails[periodsKey] = rows;
        await ctx.db.patch(prop._id, { rentalDetails } as any);

        // ── 9. Staff notification — ONE logical event, clean copy (brief
        //       §8), issued-except self, deduped by construction (it lives
        //       inside the once-only issuance transaction).
        const recipients = await ctx.db
            .query("users")
            .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
            .take(200);
        const adminRoles = new Set(["Admin", "Lawyer", "Paralegal", "ExternalCounsel"]);
        const admins = recipients.filter((u: any) => adminRoles.has(u.role) && String(u._id) !== String(auth._id || auth.id));
        const note = buildReceiptNotification({
            billingPeriod: args.billingPeriod,
            chargeTypeLabel,
            receiptNumber,
            amount: args.amount,
        });
        for (const admin of admins) {
            await ctx.db.insert("notifications", {
                firmId: args.firmId,
                userId: String(admin._id),
                title: note.title,
                message: note.message,
                type: 'payment_receipt',
                link: {
                    view: 'messaging',
                    initialTab: 'inbox',
                    id: String(conversation._id),
                    context: { initialTab: 'inbox', selectedInboxId: String(conversation._id), selectedInboxType: 'conversation' },
                },
                timestamp: now,
                isRead: false,
                createdAt: now,
                updatedAt: now,
            });
        }
        // Push dispatch is fire-and-forget and retry-safe: a failed or
        // replayed push can never create a second receipt or message.
        if (admins.length > 0) {
            await ctx.scheduler.runAfter(0, internal.pushNotifications.dispatchPushToUsers, {
                userIds: admins.map((a: any) => String(a._id)),
                title: note.title,
                body: note.message,
                data: { type: 'payment_receipt', view: 'messaging', conversationId: String(conversation._id), initialTab: 'inbox' },
            });
        }

        // ── 10. Audit trail — the issuance itself is an audited financial
        //        event (append-only table, fenced from generic edits).
        await ctx.db.insert("financial_audit_log", {
            firmId: args.firmId,
            tableName: 'receipts',
            recordId: String(receiptId),
            action: 'issue',
            actorEmail: (auth as any).email || args.userEmail,
            actorUserId: String(auth._id || auth.id || ''),
            reason: `Receipt ${receiptNumber} issued for ${args.billingPeriod} ${chargeTypeLabel} (${args.settlementMethod}) via ${args.channel} path.`,
            afterState: { receiptNumber, amount: args.amount, periodIndexes: indexes, billingPeriod: args.billingPeriod, status: 'ISSUED' },
            metadata: { source: 'receipts.issueReceipt', channel: args.channel },
            createdAt: now,
        });

        // ── 11. Activity log (the Sent-tab trail, same transaction now).
        const money = `₦${Math.round(args.amount).toLocaleString('en-NG')}`;
        await ctx.db.insert("automation_logs", {
            firmId: args.firmId,
            unitId: args.unitId,
            messageType: 'payment_receipt',
            channel: 'portal',
            recipient: effectiveParticipantName,
            messagePreview: `Receipt #${receiptNumber} issued to ${effectiveParticipantName} for ${chargeTypeLabel} (${args.billingPeriod})`,
            messageContent: `Receipt #${receiptNumber} issued to ${effectiveParticipantName} for ${chargeTypeLabel} (${args.billingPeriod}). Amount: ${money}. Settlement: ${args.settlementMethod}.`,
            direction: 'outbound',
            senderName: auth.name || 'Property Manager',
            status: 'sent',
            sentAt: now,
            triggeredBy: String(auth._id || auth.id || ''),
        } as any);

        return {
            success: true,
            duplicate: false,
            receiptNumber,
            receiptId: String(receiptId),
            portalMessageId: String(messageId),
            conversationId: String(conversation._id),
            billingPeriod: args.billingPeriod,
            amount: args.amount,
        };
    },
});

/* ─── lifecycle: authorised void (never delete) ──────────────────────────── */

export const voidReceipt = mutation({
    args: {
        firmId: v.string(),
        sessionToken: v.optional(v.string()),
        userEmail: v.optional(v.string()),
        receiptId: v.string(),
        /** REQUIRED — no unexplained financial mutations (audit-fence rule). */
        reason: v.string(),
        /**
         * Post a portal notice to the resident. Voiding a receipt does NOT
         * imply a refund — the notice says so explicitly (brief §6).
         */
        notifyResident: v.optional(v.boolean()),
    },
    handler: async (ctx, args) => {
        const auth = await requireStaffCaller(ctx, {
            sessionToken: args.sessionToken, userEmail: args.userEmail, firmId: args.firmId,
        });
        if (!args.reason.trim()) throw new Error("A void reason is required.");
        const receipt: any = await ctx.db.get(args.receiptId as any);
        if (!receipt || receipt.firmId !== args.firmId) throw new Error("Receipt not found.");
        if (!canTransition(receipt.status, 'void')) {
            throw new Error(`DUPLICATE_VOID: receipt ${receipt.receiptNumber} is ${receipt.status} — only an ISSUED receipt can be voided.`);
        }
        const now = Date.now();
        await ctx.db.patch(receipt._id, {
            status: 'VOID',
            voidReason: args.reason.trim(),
            voidedAt: now,
            voidedByEmail: (auth as any).email || args.userEmail,
        } as any);

        await ctx.db.insert("financial_audit_log", {
            firmId: args.firmId,
            tableName: 'receipts',
            recordId: String(receipt._id),
            action: 'void',
            actorEmail: (auth as any).email || args.userEmail,
            actorUserId: String(auth._id || auth.id || ''),
            reason: args.reason.trim(),
            beforeState: { receiptNumber: receipt.receiptNumber, status: receipt.status, amount: receipt.amount, billingPeriod: receipt.billingPeriod },
            afterState: { status: 'VOID', voidedAt: now },
            metadata: { source: 'receipts.voidReceipt' },
            createdAt: now,
        });

        // Resident-facing notice (explicitly NOT a refund statement).
        if (args.notifyResident) {
            const conversation: any = receipt.conversationId ? await ctx.db.get(receipt.conversationId as any) : null;
            if (conversation) {
                const content = `Receipt ${receipt.receiptNumber} for ${receipt.billingPeriod} ${receipt.chargeTypeLabel} (${receipt.chargeTypeLabel === 'MV' ? 'Minimum Vend' : receipt.chargeTypeLabel}) has been voided by management.\n\nVoided Receipt No: ${receipt.receiptNumber}\nReason: ${args.reason.trim()}\n\nThis void does not by itself imply a refund. Please contact management if you believe your payment record needs correction.`;
                await ctx.db.insert("portal_messages", {
                    firmId: args.firmId,
                    conversationId: String(conversation._id),
                    senderId: String(auth._id || auth.id || 'system'),
                    senderName: auth.name || 'Property Manager',
                    senderEmail: (auth as any).email,
                    senderRole: 'Admin',
                    subject: `Receipt ${receipt.receiptNumber} voided`,
                    content,
                    attachments: [],
                    attachmentNames: [],
                    propertyId: receipt.propertyId,
                    unitId: receipt.unitId,
                    status: 'unread',
                    isRead: false,
                    createdAt: now,
                    updatedAt: now,
                });
                await ctx.db.patch(conversation._id, {
                    lastMessageAt: now,
                    lastMessagePreview: content.substring(0, 80),
                    lastMessageBy: 'admin',
                    lastMessageIsAutomation: false,
                    unreadByParticipant: (conversation.unreadByParticipant || 0) + 1,
                    updatedAt: now,
                } as any);
            }
        }
        return { success: true, receiptNumber: receipt.receiptNumber, status: 'VOID' };
    },
});

/* ─── read paths ─────────────────────────────────────────────────────────── */

export const getReceiptsByProperty = query({
    args: {
        firmId: v.string(),
        sessionToken: v.optional(v.string()),
        userEmail: v.optional(v.string()),
        propertyId: v.string(),
    },
    handler: async (ctx, args) => {
        await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId: args.firmId });
        const rows = await ctx.db
            .query("receipts")
            .withIndex("by_firm_property_charge", (q: any) =>
                q.eq("firmId", args.firmId).eq("propertyId", args.propertyId))
            .take(500);
        return rows
            .sort((a: any, b: any) => (b._creationTime || 0) - (a._creationTime || 0))
            .map((r: any) => ({
                _id: String(r._id),
                receiptNumber: r.receiptNumber,
                status: r.status,
                chargeType: r.chargeType,
                chargeTypeLabel: r.chargeTypeLabel,
                billingPeriod: r.billingPeriod,
                periodIndexes: r.periodIndexes,
                anchorIndex: r.anchorIndex,
                amount: r.amount,
                settlementMethod: r.settlementMethod,
                paymentDate: r.paymentDate,
                issuedBy: r.issuedBy,
                voidReason: r.voidReason,
                replacesReceiptId: r.replacesReceiptId,
                additionalReason: r.additionalReason,
                _creationTime: r._creationTime,
            }));
    },
});

/* ─── remediation audit (P0 brief §9 — read-only, authorised review) ─────── */

/**
 * Forensic scan for the duplicate-receipt remediation report. READ-ONLY —
 * executes no corrections. Finds, per firm:
 *  - a billing period whose portal deliveries mention MULTIPLE distinct RC-
 *    numbers (the Peter Furlong pattern: two issuances, the first number
 *    survives only in the message text);
 *  - RC- numbers delivered to the portal but stamped on NO period row
 *    (delivered but never persisted);
 *  - a stamped number delivered more than once (retry-duplicated message).
 */
export const auditDuplicateReceiptIssues = query({
    args: {
        firmId: v.string(),
        sessionToken: v.optional(v.string()),
        userEmail: v.optional(v.string()),
        /** Scan window (portal messages), newest first. Default 500. */
        messageWindow: v.optional(v.number()),
    },
    handler: async (ctx, args) => {
        await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId: args.firmId });

        const properties = await ctx.db
            .query("properties")
            .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
            .take(2000);

        const stampIndex = new Map<string, { propertyId: string; unitName: string; tenantName: string; rail: 'scPeriods' | 'mvPeriods'; index: number; receiptNumber: string }>();
        for (const p of properties as any[]) {
            const rd = p.rentalDetails || {};
            for (const rail of ['scPeriods', 'mvPeriods'] as const) {
                for (const s of stampedPeriods(rd, rail)) {
                    stampIndex.set(s.receiptNumber, {
                        propertyId: String(p.id || p._id),
                        unitName: p.unitName || p.description || '',
                        tenantName: rd.tenantName || '',
                        rail,
                        index: s.index,
                        receiptNumber: s.receiptNumber,
                    });
                }
            }
        }

        const messages = await ctx.db
            .query("portal_messages")
            .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
            .order("desc")
            .take(Math.min(args.messageWindow ?? 500, 2000));

        // receiptNumber → deliveries (message text mentions the number)
        const deliveries = new Map<string, Array<{ messageId: string; conversationId: string; createdAt: number; subject: string }>>();
        for (const m of messages as any[]) {
            const haystack = `${m.subject || ''}\n${m.content || ''}`;
            for (const match of haystack.matchAll(/RC-\d{1,10}-\d+/g)) {
                const num = match[0];
                if (!deliveries.has(num)) deliveries.set(num, []);
                deliveries.get(num)!.push({
                    messageId: String(m._id),
                    conversationId: String(m.conversationId || ''),
                    createdAt: m.createdAt || m.updatedAt || 0,
                    subject: String(m.subject || ''),
                });
            }
        }

        const rows: any[] = [];
        for (const [number, msgs] of deliveries) {
            const stamp = stampIndex.get(number);
            const distinctMsgIds = new Set(msgs.map((d) => d.messageId));
            const row: any = {
                receiptNumber: number,
                deliveredMessageCount: distinctMsgIds.size,
                deliveredButNotPersisted: !stamp,
                stamp: stamp || null,
                messageIds: [...distinctMsgIds].slice(0, 10),
                latestDeliveryAt: Math.max(...msgs.map((d) => d.createdAt)),
            };
            rows.push(row);
        }
        // Periods stamped but never delivered (persistence without delivery)
        const neverDelivered = [...stampIndex.values()]
            .filter((s) => !deliveries.has(s.receiptNumber))
            .map((s) => ({ ...s, deliveredMessageCount: 0 }));

        return {
            scannedProperties: (properties as any[]).length,
            scannedMessages: (messages as any[]).length,
            duplicateDeliveries: rows
                .filter((r) => r.deliveredMessageCount > 1)
                .sort((a, b) => b.deliveredMessageCount - a.deliveredMessageCount),
            deliveredButNotPersisted: rows.filter((r) => r.deliveredButNotPersisted),
            stampedButNeverDelivered: neverDelivered,
        };
    },
});

export const getReceiptAuditWindow = query({
    args: {
        firmId: v.string(),
        sessionToken: v.optional(v.string()),
        userEmail: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId: args.firmId });
        const rows = await ctx.db
            .query("receipts")
            .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
            .take(200);
        return rows.length;
    },
});
