/**
 * ReceiptModal — Receipt preview + issuance modal.
 *
 * P0 financial-integrity round (2026-12-19): this modal used to MINT the
 * receipt number client-side (`RC-{timestamp}-{idx}`), deliver the portal
 * message first and persist afterwards — reopening the modal for the same
 * period minted a NEW number every time. Issuance now goes through the one
 * authoritative backend operation (receipts.issueReceipt): the number is
 * minted server-side from the firm's financial counter, duplicates are
 * refused/replayed, and the receipt + portal delivery + audit commit in a
 * single transaction. This modal only renders the returned number.
 *
 * If a receipt has already been issued for a period, the modal opens in
 * VIEW mode showing the existing number — a second document requires an
 * authorised supersede (not a re-click).
 */

import React, { useState, useRef } from 'react';
import { useMutation, useAction } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useCoreState } from '../../contexts/CoreContext';
import { useUI } from '../../contexts/UIContext';
import { useAuth } from '../../contexts/AuthContext';
import { XIcon, DownloadIcon, CheckCircleIcon, SendIcon } from '../../constants';
import { formatNairaFull, formatDateShort } from '../../utils/formatting';
import { buildReceiptEmailHtml, buildReceiptEmailSubject, buildReceiptPdfBase64, receiptPdfFileName, buildTenantPortalLoginUrl } from '../../utils/emailDelivery';
import { formatFirmLegalName, formatSignerBlock } from '../../utils/professionalIdentity';
import { ServiceChargePeriod } from '../../types';

import { Z_CLASS } from '../../overlays/constants';
import { useOverlayBehavior } from '../../overlays/primitives/useOverlayBehavior';
interface ReceiptModalProps {
    period: ServiceChargePeriod;
    chargeType: 'SC' | 'MV';
    unitName: string;
    tenantName: string;
    unitId?: string;
    propertyId?: string;
    /** Advance receipts: what the payment covers, e.g. "Sep 2026 – Feb 2027 (6 months)". */
    coverageNote?: string;
    /** Resident's email — the receipt is emailed here (best-effort). */
    tenantEmail?: string;
    onClose: () => void;
    onIssued?: (receiptNumber: string) => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
    period, chargeType, unitName, tenantName, unitId, propertyId, coverageNote, tenantEmail, onClose, onIssued,
}) => {
    const { coreState } = useCoreState();
    const { currentUser, bearerToken } = useAuth();
    const { addToast } = useUI();
    const issueReceipt = useMutation(api.receipts.issueReceipt);
    const sendEmail = useAction(api.communications.sendEmail);

    // The period's ALREADY-ISSUED number (view mode) — the authoritative
    // document. A period with an active receipt NEVER gets a second one here.
    const existingNumber = typeof (period as any)?.receiptNumber === 'string' && (period as any).receiptNumber.startsWith('RC-')
        ? (period as any).receiptNumber as string
        : null;
    const [issuedNumber, setIssuedNumber] = useState<string | null>(null);
    const [hasIssued, setHasIssued] = useState<boolean>(!!existingNumber);
    const [isIssuing, setIsIssuing] = useState(false);
    // Before issuance the number simply does not exist yet — no client minting.
    const displayNumber = existingNumber || issuedNumber;

    // Shared overlay-behaviour contract (interaction audit D3/D9/D10):
    // focus trap + body scroll lock + Escape. The receipt previously had no
    // Escape of its own, so the Quick Payment Drawer's listener closed the
    // ENTIRE chain behind it; with the escape stack, Escape closes only the
    // receipt while it is the topmost overlay.
    const panelRef = useRef<HTMLDivElement>(null);
    useOverlayBehavior({ isOpen: true, onClose, panelRef });

    const chargeTypeLabel = chargeType === 'SC' ? 'Service Charge' : 'Minimum Vend';
    const amountPaid = period.amount;
    const paymentDate = period.paidDate || new Date().toISOString().split('T')[0];
    const settlementMethod = period.paidOnTime === false ? 'Paid Late' :
                              period.paidOnTime === true ? 'Paid On Time' :
                              period.isAdvance || coverageNote ? 'Advance Payment' : 'Settled';
    const billingPeriod = (() => {
        try { return new Date(period.dueDate).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }); }
        catch { return `Period ${period.index}`; }
    })();

    const firmName = coreState?.firmDetails?.name || 'PracticePro';
    // Correspondence identity — the legal form rides on the firm name and
    // the issuer carries their professional title (2026-09-12).
    const firmLegalName = formatFirmLegalName({
        name: coreState?.firmDetails?.name,
        legalEntityType: (coreState?.firmDetails as any)?.legalEntityType,
        legalEntityCustom: (coreState?.firmDetails as any)?.legalEntityCustom,
    });
    const signerBlock = formatSignerBlock({
        userName: currentUser?.name,
        professionalTitle: (currentUser as any)?.professionalTitle,
        titleCustom: (currentUser as any)?.titleCustom,
        firmLegalName,
    });

    const handleDownloadPdf = () => {
        if (!displayNumber) {
            addToast('Issue the receipt first — the server assigns the receipt number.', { type: 'info' });
            return;
        }
        // Generate an inline printable receipt (HTML → print dialog → save as PDF).
        // This avoids the heavy jsPDF dependency for a simple receipt.
        const receiptHtml = `
<!DOCTYPE html><html><head><title>Receipt ${displayNumber}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 40px auto; padding: 20px; color: #1e293b; }
  .header { text-align: center; border-bottom: 2px solid #10b981; padding-bottom: 16px; margin-bottom: 24px; }
  .firm-name { font-size: 20px; font-weight: 800; color: #10b981; }
  .receipt-title { font-size: 14px; text-transform: uppercase; letter-spacing: 2px; color: #64748b; margin-top: 4px; }
  .receipt-no { font-size: 12px; color: #94a3b8; margin-top: 4px; }
  .details { margin-bottom: 24px; }
  .row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #f1f5f9; }
  .label { font-size: 13px; color: #64748b; font-weight: 600; }
  .value { font-size: 13px; color: #1e293b; font-weight: 700; }
  .amount-row { background: #f0fdf4; padding: 16px; border-radius: 8px; margin: 16px 0; }
  .amount-label { font-size: 12px; color: #10b981; font-weight: 700; text-transform: uppercase; }
  .amount-value { font-size: 24px; font-weight: 800; color: #10b981; }
  .footer { text-align: center; margin-top: 32px; font-size: 11px; color: #94a3b8; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 12px; font-size: 11px; font-weight: 700; background: #d1fae5; color: #065f46; }
</style></head><body>
  <div class="header">
    <div class="firm-name">${firmName}</div>
    <div class="receipt-title">Official Payment Receipt</div>
    <div class="receipt-no">Receipt No: ${displayNumber}</div>
  </div>
  <div class="details">
    <div class="row"><span class="label">Resident Name</span><span class="value">${tenantName}</span></div>
    <div class="row"><span class="label">Unit</span><span class="value">${unitName}</span></div>
    <div class="row"><span class="label">Charge Type</span><span class="value">${chargeTypeLabel}</span></div>
    <div class="row"><span class="label">Billing Period</span><span class="value">${coverageNote || billingPeriod}</span></div>
    ${coverageNote ? `<div class="row"><span class="label">Covers</span><span class="value">${coverageNote}</span></div>` : ''}
    <div class="row"><span class="label">Payment Date</span><span class="value">${formatDateShort(paymentDate)}</span></div>
    <div class="row"><span class="label">Settlement Method</span><span class="value"><span class="badge">${settlementMethod}</span></span></div>
  </div>
  <div class="amount-row">
    <div class="amount-label">Amount Paid</div>
    <div class="amount-value">${formatNairaFull(amountPaid)}</div>
  </div>
  <div class="footer">
    <p>This is an official receipt generated by ${firmName} via Atrium.</p>
    <p>Issued on ${formatDateShort(new Date().toISOString())}</p>
    <p>Built by PracticePro Systems Ltd · Lagos, Nigeria</p>
  </div>
</body></html>`;
        const printWindow = window.open('', '_blank');
        if (printWindow) {
            printWindow.document.write(receiptHtml);
            printWindow.document.close();
            printWindow.focus();
            setTimeout(() => printWindow.print(), 300);
        } else {
            addToast('Please allow popups to download the receipt.', { type: 'error' });
        }
    };

    const handleIssueToPortal = async () => {
        setIsIssuing(true);
        try {
            const firmId = coreState?.firmDetails?.id || currentUser?.firmId || '';
            // ONE authoritative backend issuance: number minted server-side,
            // duplicate-guarded, stamped, delivered and audited in one txn.
            const result: any = await issueReceipt({
                firmId,
                sessionToken: bearerToken ?? undefined,
                userEmail: currentUser?.email,
                propertyId: propertyId || unitId || '',
                unitId: unitId,
                unitName,
                chargeType,
                periodIndexes: [period.index],
                anchorIndex: period.index,
                amount: amountPaid,
                billingPeriod: coverageNote || billingPeriod,
                settlementMethod,
                paymentDate,
                tenantName,
                tenantEmail: (tenantEmail || '').trim() || undefined,
                channel: 'manual',
            });
            const serverNumber: string = result.receiptNumber;
            setIssuedNumber(serverNumber);
            setHasIssued(true);
            onIssued?.(serverNumber);

            // Best-effort resident email — SECONDARY, never affects receipt
            // state. The receipt rides as a real PDF attachment (the same
            // document shape as the portal copy).
            let emailedTo: string | null = null;
            const to = (tenantEmail || '').trim();
            if (to) {
                let attachment: { name: string; contentBase64: string } | undefined;
                try {
                    attachment = {
                        name: receiptPdfFileName(serverNumber),
                        contentBase64: buildReceiptPdfBase64({
                            firmName,
                            firmLegalName,
                            signerBlock,
                            receiptNumber: serverNumber,
                            tenantName,
                            unitName,
                            chargeTypeLabel,
                            billingPeriod,
                            amountPaid,
                            paymentDate,
                            settlementMethod,
                            coverageNote,
                        }),
                    };
                } catch (pdfErr: any) {
                    console.warn('Receipt PDF generation failed — emailing without attachment:', pdfErr);
                }
                try {
                    const emailResult = await sendEmail({
                        to,
                        toName: tenantName,
                        sessionToken: bearerToken ?? undefined,
                        subject: buildReceiptEmailSubject({ receiptNumber: serverNumber, chargeTypeLabel, billingPeriod: coverageNote || billingPeriod }),
                        htmlContent: buildReceiptEmailHtml({
                            firmName,
                            firmLegalName,
                            signerBlock,
                            receiptNumber: serverNumber,
                            tenantName,
                            unitName,
                            chargeTypeLabel,
                            billingPeriod,
                            amountPaid,
                            paymentDate,
                            settlementMethod,
                            coverageNote,
                            pdfAttached: !!attachment,
                            portalUrl: buildTenantPortalLoginUrl(to),
                        }),
                        firmId,
                        senderName: firmName,
                        replyTo: currentUser?.email || undefined,
                        ...(attachment ? { attachment } : {}),
                    } as any);
                    if (emailResult?.success && !emailResult?.simulated) emailedTo = to;
                    else console.warn('Receipt email not delivered:', emailResult?.error);
                } catch (emailErr: any) {
                    console.warn('Receipt email send failed (receipt was issued):', emailErr);
                }
            }

            addToast(
                result.duplicate
                    ? `Receipt ${serverNumber} already covers this period — no duplicate created.`
                    : `Receipt ${serverNumber} issued to ${tenantName}'s portal${emailedTo ? ` + emailed to ${emailedTo}` : ''}.`,
                { type: 'success' },
            );
        } catch (err: any) {
            const msg = String(err?.message || err || '');
            const existing = msg.match(/RC-\d{1,10}-\d+/)?.[0];
            if (msg.includes('DUPLICATE_RECEIPT')) {
                addToast(`Receipt ${existing || ''} already covers this period — use "View Issued Receipt"; corrections require an authorised supersede.`.replace('  ', ' '), { type: 'info' });
            } else {
                addToast(msg || 'Failed to issue receipt. A retry can never create a duplicate.', { type: 'error' });
            }
        } finally {
            setIsIssuing(false);
        }
    };

    return (
        /* modalPeak (5000) — interaction audit: receipts open FROM overlays
           (Quick Payment Drawer 4501; nestedDrawer 4701 inside the unit
           drawer). modalStack (4600) sat BELOW that nested rung and the
           receipt could render behind its own opener. */
        <div className={`fixed inset-0 ${Z_CLASS.modalPeak} flex items-center justify-center p-4`} role="dialog" aria-modal="true">
            {/* Backdrop */}
            <div
                className="absolute inset-0 bg-black/60 sm:backdrop-blur-sm pointer-events-auto"
                onClick={onClose}
                aria-hidden="true"
            />
            {/* Modal */}
            <div
                ref={panelRef}
                className="relative w-full max-w-md max-h-[90vh] flex flex-col rounded-2xl overflow-hidden shadow-2xl bg-white dark:bg-zinc-900 border border-slate-200/70 dark:border-zinc-700/60 pointer-events-auto"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-zinc-800 flex-shrink-0">
                    <div>
                        <p className="text-2xs font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-widest">
                            {chargeTypeLabel} · {coverageNote || billingPeriod}
                        </p>
                        <h2 className="text-lg font-black text-slate-900 dark:text-white">
                            {existingNumber ? 'Issued Receipt' : hasIssued ? 'Receipt Issued' : 'Receipt Preview'}
                        </h2>
                        <p className="text-xs font-bold text-slate-500 dark:text-zinc-400 mt-0.5">{displayNumber || 'Number assigned when issued'}</p>
                    </div>
                    <button
                        onClick={onClose}
                        className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-zinc-800 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white transition-colors"
                    >
                        <XIcon className="w-4 h-4" />
                    </button>
                </div>

                {/* Body — Receipt Preview */}
                <div className="flex-1 overflow-y-auto p-5 space-y-4">
                    {/* Firm header */}
                    <div className="text-center pb-3 border-b border-slate-100 dark:border-zinc-800">
                        <p className="text-base font-black text-emerald-600 dark:text-emerald-400">{firmName}</p>
                        <p className="text-2xs font-bold text-slate-400 uppercase tracking-widest mt-0.5">Official Payment Receipt</p>
                    </div>

                    {/* Receipt details */}
                    <div className="space-y-2">
                        <div className="flex justify-between py-1.5 border-b border-slate-50 dark:border-zinc-800/50">
                            <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400">Receipt No</span>
                            <span className="text-xs font-bold text-slate-900 dark:text-white">{displayNumber || 'Assigned when issued'}</span>
                        </div>
                        <div className="flex justify-between py-1.5 border-b border-slate-50 dark:border-zinc-800/50">
                            <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400">Resident</span>
                            <span className="text-xs font-bold text-slate-900 dark:text-white">{tenantName}</span>
                        </div>
                        <div className="flex justify-between py-1.5 border-b border-slate-50 dark:border-zinc-800/50">
                            <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400">Unit</span>
                            <span className="text-xs font-bold text-slate-900 dark:text-white">{unitName}</span>
                        </div>
                        <div className="flex justify-between py-1.5 border-b border-slate-50 dark:border-zinc-800/50">
                            <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400">Charge Type</span>
                            <span className="text-xs font-bold text-slate-900 dark:text-white">{chargeTypeLabel}</span>
                        </div>
                        <div className="flex justify-between py-1.5 border-b border-slate-50 dark:border-zinc-800/50">
                            <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400">Billing Period</span>
                            <span className="text-xs font-bold text-slate-900 dark:text-white">{coverageNote || billingPeriod}</span>
                        </div>
                        {coverageNote && (
                            <div className="flex justify-between py-1.5 border-b border-slate-50 dark:border-zinc-800/50">
                                <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400">Covers</span>
                                <span className="text-xs font-bold text-blue-700 dark:text-blue-300">{coverageNote}</span>
                            </div>
                        )}
                        <div className="flex justify-between py-1.5 border-b border-slate-50 dark:border-zinc-800/50">
                            <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400">Payment Date</span>
                            <span className="text-xs font-bold text-slate-900 dark:text-white">{formatDateShort(paymentDate)}</span>
                        </div>
                        <div className="flex justify-between py-1.5 border-b border-slate-50 dark:border-zinc-800/50">
                            <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400">Settlement</span>
                            <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                                period.paidOnTime === false ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400' :
                                period.isAdvance ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400' :
                                'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'
                            }`}>{settlementMethod}</span>
                        </div>
                    </div>

                    {/* Amount Paid — highlighted */}
                    <div className="bg-emerald-50 dark:bg-emerald-900/20 rounded-lg p-4 text-center">
                        <p className="text-2xs font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-widest mb-1">Amount Paid</p>
                        <p className="text-2xl font-black text-emerald-700 dark:text-emerald-400">{formatNairaFull(amountPaid)}</p>
                    </div>

                    {/* Issued confirmation */}
                    {hasIssued && (
                        <div className="flex items-center gap-2 p-3 bg-emerald-50 dark:bg-emerald-900/20 rounded-lg border border-emerald-200 dark:border-emerald-800/40 animate-in fade-in slide-in-from-bottom-2 duration-300">
                            <CheckCircleIcon className="w-4 h-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
                            <p className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                                Receipt published to resident's portal + activity log.
                            </p>
                        </div>
                    )}
                </div>

                {/* Footer — Action buttons */}
                <div className="flex-shrink-0 px-5 py-4 border-t border-slate-100 dark:border-zinc-800 flex flex-col sm:flex-row gap-2 bg-white dark:bg-zinc-900">
                    <button
                        onClick={handleDownloadPdf}
                        className="flex-1 px-4 py-2.5 text-sm font-bold bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 rounded-lg hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors flex items-center justify-center gap-2"
                    >
                        <DownloadIcon className="w-4 h-4" />
                        Download PDF
                    </button>
                    <button
                        onClick={handleIssueToPortal}
                        disabled={isIssuing || hasIssued}
                        className="flex-1 px-4 py-2.5 text-sm font-bold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
                    >
                        {isIssuing ? (
                            <>
                                <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                Issuing…
                            </>
                        ) : hasIssued ? (
                            <>
                                <CheckCircleIcon className="w-4 h-4" />
                                Issued
                            </>
                        ) : (
                            <>
                                <SendIcon className="w-4 h-4" />
                                Issue to Resident
                            </>
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default ReceiptModal;
