
import React, { useState } from 'react';
import { Invoice, FirmDetails, Contact, ModalType, View, InvoiceStatus } from '../../types';
import { PrinterIcon, MailIcon, CheckCircleIcon, TrashIcon, RevertIcon, ZoomInIcon, ZoomOutIcon } from '../../constants';
import { formatNaira } from '../../utils/formatting';
import { addressDisplayLines } from '../../utils/nigeriaAddress';
import { invoiceTotalAmount, invoiceOutstanding, invoiceAmountPaid } from '../../utils/invoiceFinancials';
import NairaSymbol from '../NairaSymbol';
import { generateInvoicePdf } from '../../services/reportGenerator';
import { useCoreState } from '../../contexts/CoreContext';
import { useDataActions } from '../../contexts/DataContext';
import { useUI } from '../../contexts/UIContext';
import { useFinanceState } from '../../contexts/FinanceContext';
import { useMatterState } from '../../contexts/MatterContext';
import Tooltip from '../Tooltip';
import { Breadcrumbs } from '../Breadcrumbs';
import { VoidInvoiceModal } from '../BillingView';
import ErrorBoundary from '../ErrorBoundary';

import { Skeleton } from '../ui/Skeleton';
const InvoiceDetailViewContent: React.FC = () => {
    const { financeState } = useFinanceState();
    const { coreState, isDataLoaded } = useCoreState();
    const { matterState } = useMatterState();
    const { handleUpdateInvoiceStatus, handleRevertPayment, handleRecordInvoicePayment, handleSendInvoiceReminder, handleVoidInvoice, handleReinstateInvoice } = useDataActions();
    const { closeModal, navigateTo, openModal, addToast, selectedId: invoiceId, currentHistoryEntry, goBack } = useUI();

    const invoice = financeState.invoices.find((i: any) => i.id === invoiceId);
    const firmDetails = coreState.firmDetails;
    const client = invoice ? matterState.contacts.find((c: any) => c.id === invoice.client?.id) : null;
    const previousViewName = (currentHistoryEntry.previousView as string) || 'billing';

    const onGoBack = () => goBack();
    const onViewReceipt = (id: string) => navigateTo('receiptDetail', id);

    // NOTE: All hooks must run BEFORE any conditional return (Rules of Hooks).
    // Previously, `if (!invoice) return (...)` was placed BEFORE useState(zoom),
    // causing a "Rendered fewer hooks than expected" crash when the invoice
    // resolved from undefined to a value. Now the hook runs unconditionally.
    const [zoom, setZoom] = useState(() => {
        if (typeof window !== 'undefined' && window.innerWidth < 800) {
            return Math.max(0.3, window.innerWidth / 850);
        }
        return 0.85;
    });
    const handleZoomIn = () => setZoom(z => Math.min(z + 0.05, 1.5));
    const handleZoomOut = () => setZoom(z => Math.max(z - 0.05, 0.3));

    if (!invoice) {
        // CRO AUDIT FIX: distinguish "still loading" from "not found".
        // Previously this branch showed a loading skeleton FOREVER for a
        // stale/deleted invoice id (deep link, or invoice deleted in another
        // tab) — a dead end with no back affordance.
        if (!isDataLoaded) {
            return (
                <div className="h-full flex flex-col items-center justify-center text-slate-400 p-8">
                    <div className="w-full max-w-2xl space-y-4">
                        <Skeleton variant="text" className="h-8 w-1/3" />
                        <Skeleton variant="text" className="h-32" />
                        <Skeleton variant="text" className="h-48" />
                    </div>
                    <p className="text-sm text-slate-400 mt-4">Loading invoice…</p>
                </div>
            );
        }
        return (
            <div className="h-full flex flex-col items-center justify-center text-slate-400 p-8 gap-3">
                <p className="text-lg font-medium">Invoice not found</p>
                <p className="text-sm">It may have been deleted, or the link you used is out of date.</p>
                <button onClick={() => navigateTo('billing')} className="px-4 py-2 text-xs font-bold uppercase tracking-widest bg-slate-100 dark:bg-zinc-800 rounded-lg hover:bg-slate-200 transition-colors">
                    ← Back to Financials
                </button>
            </div>
        );
    }


    // ─── V2 (V-FIN-10): the ONE totals contract — same helpers the server
    //    fence and every other surface use. The pre-V2 local recomputation
    //    (`subTotal !== undefined ? subTotal : lineItems` + tax) was yet
    //    another formula that could disagree with the persisted total.
    const subTotal = invoice.subTotal !== undefined
        ? invoice.subTotal
        : (invoice.lineItems || []).reduce((sum: number, item: any) => sum + (item.total || 0), 0);
    const taxAmount = invoice.taxAmount !== undefined ? invoice.taxAmount : 0;
    const totalAmount = invoiceTotalAmount(invoice as any);
    const amountPaid = invoiceAmountPaid(invoice as any);
    const outstanding = invoiceOutstanding(invoice as any);
    const whtAmount = (invoice as any).withholdingAmount ?? 0;
    const netReceivable = (invoice as any).netReceivable ?? totalAmount - whtAmount;

    const isLocked = invoice.status === InvoiceStatus.Paid || invoice.status === InvoiceStatus.Reversed;
    const isVoided = (invoice as any).recordStatus === 'voided' || invoice.status === InvoiceStatus.Void;

    // UX-22 (one retirement path): the raw permanent Delete is REPLACED by
    // the same audited Void/Reinstate flow the invoice list uses
    // (reason REQUIRED, financial_audit_log entry, record kept for
    // forensics, excluded from every total). The detail page previously
    // punched a hole in the audit trail the list view promises.
    const [voidModal, setVoidModal] = useState<'void' | 'reinstate' | null>(null);

    // V2 (V-FIN-7/9): records a REAL payment through the audited lifecycle.
    //    The pre-V2 dialog promised it would "create a permanent financial
    //    record with a receipt" — no receipt was ever created. The
    //    recording IS permanent (financial audit log); a receipt document is
    //    NOT generated, and the message no longer claims one.
    const handleMarkAsPaid = () => {
        openModal('deleteConfirmation', invoice.id, {
            title: 'Record Invoice Payment?',
            message: `This records a confirmed payment of ${formatNaira(outstanding > 0 ? outstanding : totalAmount)} against invoice ${invoice.invoiceNumber} with a permanent audit-trail entry, and marks it Paid.`,
            onConfirm: async () => {
                try {
                    await handleRecordInvoicePayment(invoice.id, outstanding > 0 ? outstanding : totalAmount, {
                        paymentMethod: 'manual',
                        note: 'Payment confirmed from invoice detail',
                    });
                } catch { /* the hook toasts the failure */ }
                closeModal();
            },
            confirmText: 'Record Payment',
            confirmButtonClass: 'bg-green-600 hover:bg-green-700'
        });
    };

    // V2 (V-FIN-7): the pre-V2 dialog promised a credit note and unbilling
    //    of time/expenses — neither existed. What a revert ACTUALLY does:
    //    record (with a required reason) that the payment should not have
    //    been recorded, return the invoice to unpaid and clear the payment
    //    amount. The reversal is permanent in the audit trail.
    const handleRevert = () => {
        openModal('deleteConfirmation', invoice.id, {
            title: `Revert Payment for Invoice ${invoice.invoiceNumber}?`,
            message: (
                <div>
                    <p>This records that the payment(s) on this invoice should not have been recorded: the invoice returns to <strong>Unpaid</strong> and the recorded payment amount is cleared. The reason and full before/after are kept in the financial audit log.</p>
                    <p className="mt-2">This does <strong>not</strong> create a credit note and does <strong>not</strong> unbill time or expenses.</p>
                </div>
            ),
            onConfirm: async () => {
                await handleRevertPayment(invoice.id, 'Payment reverted from invoice detail view');
                closeModal();
            },
            confirmText: 'Confirm and Revert',
            confirmButtonClass: 'bg-red-600 hover:bg-red-700'
        });
    }

    const handleDownloadPdf = async () => {
        if (client) {
            await generateInvoicePdf(invoice, firmDetails, client);
        } else {
            addToast("Client details could not be found to generate the PDF.", { type: 'error' });
        }
    };

    const dateOptions: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' };
    const headerTextColor = firmDetails.headerTextColor || '#111827'; // Default to slate-900

    return (
        <div className="h-full flex flex-col bg-slate-100 dark:bg-zinc-900 relative overflow-hidden">
            {/* Top Bar */}
            <div className="flex-shrink-0 flex items-center justify-between px-3 sm:px-6 py-3 sm:py-4 bg-white dark:bg-zinc-800 border-b border-slate-200 dark:border-zinc-700 z-20">
                <Breadcrumbs items={[
                    { label: 'Financials', onClick: () => goBack() },
                    { label: invoice.invoiceNumber }
                ]} />
                <div className="flex items-center gap-1 sm:gap-2">
                    <Tooltip text="Zoom Out"><button onClick={handleZoomOut} className="p-1 sm:p-2 rounded-full hover:bg-slate-100 dark:hover:bg-zinc-700 text-slate-500"><ZoomOutIcon className="w-4 h-4 sm:w-5 sm:h-5" /></button></Tooltip>
                    <span className="text-2xs sm:text-xs font-mono text-slate-400 w-8 sm:w-12 text-center">{Math.round(zoom * 100)}%</span>
                    <Tooltip text="Zoom In"><button onClick={handleZoomIn} className="p-1 sm:p-2 rounded-full hover:bg-slate-100 dark:hover:bg-zinc-700 text-slate-500"><ZoomInIcon className="w-4 h-4 sm:w-5 sm:h-5" /></button></Tooltip>
                    <div className="hidden sm:block h-6 w-px bg-slate-200 dark:border-zinc-700 mx-1 sm:mx-2"></div>

                    <button onClick={handleDownloadPdf} className="flex items-center justify-center sm:gap-2 px-2 sm:px-3 py-1.5 sm:py-2 bg-white dark:bg-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-600 text-slate-700 dark:text-zinc-200 border border-slate-200 dark:border-zinc-600 rounded-lg font-medium text-xs sm:text-sm transition-colors shadow-sm ml-1">
                        <PrinterIcon className="w-4 h-4" />
                        <span className="hidden sm:inline">PDF</span>
                    </button>

                    {invoice.status === InvoiceStatus.Unpaid || invoice.status === InvoiceStatus.Overdue || invoice.status === InvoiceStatus.Sent || invoice.status === InvoiceStatus.Draft || invoice.status === InvoiceStatus.PartiallyPaid ? (
                        <>
                            <button onClick={() => handleSendInvoiceReminder(invoice.id)} className="flex items-center justify-center sm:gap-2 px-2 sm:px-3 py-1.5 sm:py-2 bg-white dark:bg-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-600 text-slate-700 dark:text-zinc-200 border border-slate-200 dark:border-zinc-600 rounded-lg font-medium text-xs sm:text-sm transition-colors shadow-sm">
                                <MailIcon className="w-4 h-4" />
                                <span className="hidden sm:inline">Reminder</span>
                            </button>
                            <div className="hidden sm:block h-6 w-px bg-slate-200 dark:border-zinc-700 mx-1 sm:mx-2"></div>
                            <button onClick={handleMarkAsPaid} className="flex items-center justify-center sm:gap-2 px-2 sm:px-4 py-1.5 sm:py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg font-bold text-xs sm:text-sm transition-colors shadow-sm whitespace-nowrap">
                                <CheckCircleIcon className="w-4 h-4" />
                                <span className="hidden sm:inline">Mark as Paid</span>
                            </button>
                        </>
                    ) : invoice.status === InvoiceStatus.Paid ? (
                        <>
                            <button onClick={() => onViewReceipt(invoice.id)} className="flex items-center justify-center sm:gap-2 px-2 sm:px-4 py-1.5 sm:py-2 bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 border border-green-200 dark:border-green-800 rounded-lg font-bold text-xs sm:text-sm transition-colors shadow-sm whitespace-nowrap">
                                <CheckCircleIcon className="w-4 h-4" />
                                <span className="hidden sm:inline">View Receipt</span>
                            </button>
                            <Tooltip text="Revert Payment"><button onClick={handleRevert} className="p-1.5 sm:p-2 rounded-lg hover:bg-yellow-100 text-yellow-600 border border-transparent hover:border-yellow-200 transition-all"><RevertIcon className="w-4 h-4 sm:w-5 sm:h-5" /></button></Tooltip>
                        </>
                    ) : null}

                    {isVoided ? (
                        <>
                            <div className="hidden sm:block h-6 w-px bg-slate-200 dark:border-zinc-700 mx-1 sm:mx-2"></div>
                            <Tooltip text="Reinstate (audited)"><button onClick={() => setVoidModal('reinstate')} aria-label="Reinstate invoice" className="p-1.5 sm:p-2 rounded-lg hover:bg-emerald-100 text-status-success border border-transparent hover:border-emerald-200 transition-all"><RevertIcon className="w-4 h-4 sm:w-5 sm:h-5" /></button></Tooltip>
                        </>
                    ) : (
                        <>
                            <div className="hidden sm:block h-6 w-px bg-slate-200 dark:border-zinc-700 mx-1 sm:mx-2"></div>
                            <Tooltip text="Void (audited — keeps the audit trail)"><button onClick={() => setVoidModal('void')} aria-label="Void invoice" className="p-1.5 sm:p-2 rounded-lg hover:bg-rose-100 text-status-danger border border-transparent hover:border-rose-200 transition-all"><TrashIcon className="w-4 h-4 sm:w-5 sm:h-5" /></button></Tooltip>
                        </>
                    )}
                </div>
            </div>

            {/* Preview Area - Simulates A4 Paper */}
            <div className="flex-grow overflow-auto bg-slate-200/50 dark:bg-zinc-900 flex justify-center items-start lg:items-start p-2 sm:p-8 pt-4 pb-24">
                <div
                    className="bg-white dark:bg-zinc-900 text-black shadow-2xl transition-transform duration-200 origin-top flex-shrink-0 relative overflow-hidden"
                    style={{
                        width: '210mm',
                        minWidth: '210mm',
                        minHeight: '297mm',
                        transform: `scale(${zoom})`,
                        transformOrigin: 'top center',
                        marginBottom: `${297 * (1 - zoom)}mm`, 
                    }}
                >
                    {/* Letterhead Background Image (Absolute Positioned) */}
                    {firmDetails.letterheadUrl && (
                        <img
                            src={firmDetails.letterheadUrl}
                            alt="Letterhead"
                            className="absolute inset-0 w-[210mm] max-w-none h-full object-cover z-0 pointer-events-none"
                        />
                    )}

                    {/* Content Container (Relative Z-10) */}
                    <div className="relative z-10 p-[15mm] h-full flex flex-col">

                        {/* Header Section */}
                        <header className="mb-8">
                            <div className="flex justify-between items-start">
                                <div>
                                    {firmDetails.logoUrl && !firmDetails.letterheadUrl && (
                                        <img src={firmDetails.logoUrl} alt="Firm Logo" className="h-24 w-auto object-contain" />
                                    )}
                                </div>
                                <div className="text-right ml-auto" style={{ color: headerTextColor }}>
                                    <h2 className="text-3xl font-bold mb-1" style={{ color: 'inherit' }}>{firmDetails.name}</h2>
                                    <p className="text-xs whitespace-pre-line" style={{ color: 'inherit', opacity: 0.9 }}>{firmDetails.address}</p>
                                </div>
                            </div>
                            <div className="py-6 border-b border-dim-200"></div>
                        </header>

                        <div className="flex justify-between mb-12">
                            <div className="max-w-[50%]">
                                <p className="text-xs font-bold text-dim-500 uppercase tracking-wider mb-2">Billed To</p>
                                <p className="font-bold text-dim-900 text-lg truncate">{client?.name}</p>
                                {client?.address && <p className="text-sm text-dim-600 whitespace-pre-line mt-1">{addressDisplayLines(client.address)}</p>}
                            </div>
                            <div className="text-right">
                                <h1 className="text-4xl font-bold text-dim-900 mb-2">INVOICE</h1>
                                <div className="text-sm">
                                    <p><span className="font-semibold text-dim-600">Invoice #:</span> {invoice.invoiceNumber}</p>
                                    <p><span className="font-semibold text-dim-600">Date:</span> {new Date(invoice.issueDate).toLocaleDateString('en-GB', dateOptions)}</p>
                                    <p><span className="font-semibold text-dim-600">Due Date:</span> {new Date(invoice.dueDate).toLocaleDateString('en-GB', dateOptions)}</p>
                                </div>
                            </div>
                        </div>

                        <table className="w-full mb-8 table-fixed">
                            <thead>
                                <tr className="bg-primary-600 text-white">
                                    <th className="py-2 px-3 text-left text-sm font-bold uppercase w-1/2">Description</th>
                                    <th className="py-2 px-3 text-right text-sm font-bold uppercase w-1/6">Hours</th>
                                    <th className="py-2 px-3 text-right text-sm font-bold uppercase w-1/6">Rate</th>
                                    <th className="py-2 px-3 text-right text-sm font-bold uppercase w-1/6">Amount</th>
                                </tr>
                            </thead>
                            <tbody className="text-sm text-dim-700">
                                {(invoice.lineItems || []).map((item: any, idx: number) => (
                                    <tr key={item.id} className={idx % 2 === 0 ? 'bg-white dark:bg-zinc-900' : 'bg-slate-50 dark:bg-zinc-800/50'}>
                                        <td className="py-3 px-3 border-b border-slate-100 whitespace-pre-wrap break-words">{item.description}</td>
                                        <td className="py-3 px-3 text-right border-b border-slate-100 whitespace-nowrap">{item.hours > 0 ? item.hours.toFixed(2) : '-'}</td>
                                        <td className="py-3 px-3 text-right border-b border-slate-100 whitespace-nowrap">{item.rate > 0 ? <><NairaSymbol />{formatNaira(item.rate)}</> : '-'}</td>
                                        <td className="py-3 px-3 text-right border-b border-slate-100 font-medium whitespace-nowrap"><NairaSymbol />{formatNaira(item.total)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>

                        <div className="flex justify-end">
                            <div className="w-1/2">
                                <div className="flex justify-between py-2 text-sm">
                                    <span className="font-medium text-dim-600">Subtotal</span>
                                    <span className="whitespace-nowrap text-right"><NairaSymbol />{formatNaira(subTotal)}</span>
                                </div>
                                {taxAmount > 0 && (
                                    <div className="flex justify-between py-2 text-sm border-b border-dim-200">
                                        <span className="font-medium text-dim-600">VAT{typeof (invoice as any).taxRate === 'number' ? ` (${(invoice as any).taxRate}%)` : ''}</span>
                                        <span className="whitespace-nowrap text-right"><NairaSymbol />{formatNaira(taxAmount)}</span>
                                    </div>
                                )}
                                {whtAmount > 0 && (
                                    <div className="flex justify-between py-2 text-sm">
                                        <span className="font-medium text-dim-600">Withholding tax{typeof (invoice as any).withholdingRate === 'number' ? ` (${(invoice as any).withholdingRate}%)` : ''}</span>
                                        <span className="whitespace-nowrap text-right"><NairaSymbol />{formatNaira(whtAmount)}</span>
                                    </div>
                                )}
                                {whtAmount > 0 && (
                                    <div className="flex justify-between py-2 text-sm border-b border-dim-200">
                                        <span className="font-medium text-dim-600">Net receivable</span>
                                        <span className="whitespace-nowrap text-right"><NairaSymbol />{formatNaira(netReceivable)}</span>
                                    </div>
                                )}
                                <div className="flex justify-between py-3 text-xl font-bold text-dim-900 mt-2">
                                    <span>Total</span>
                                    <span className="whitespace-nowrap text-right" title={`₦${formatNaira(totalAmount)}`}><NairaSymbol />{formatNaira(totalAmount)}</span>
                                </div>
                                {amountPaid > 0 && (
                                    <>
                                        <div className="flex justify-between py-2 text-sm text-emerald-700 dark:text-emerald-400">
                                            <span className="font-medium">Paid to date</span>
                                            <span className="whitespace-nowrap text-right"><NairaSymbol />{formatNaira(amountPaid)}</span>
                                        </div>
                                        <div className="flex justify-between py-2 text-sm font-bold">
                                            <span>Outstanding</span>
                                            <span className="whitespace-nowrap text-right"><NairaSymbol />{formatNaira(outstanding)}</span>
                                        </div>
                                    </>
                                )}
                            </div>
                        </div>

                        <div className="mt-auto pt-12">
                            <h4 className="font-bold text-dim-800 text-sm uppercase tracking-wider mb-2">Payment Details</h4>
                            <div className="bg-slate-50 dark:bg-zinc-800/50 p-4 rounded-lg border border-slate-200 text-sm text-dim-700">
                                <div className="grid grid-cols-2 gap-4">
                                    <div>
                                        <span className="block text-xs text-dim-500">Bank Name</span>
                                        <span className="font-semibold">{invoice.paymentDetails?.bankName || 'N/A'}</span>
                                    </div>
                                    <div>
                                        <span className="block text-xs text-dim-500">Account Number</span>
                                        <span className="font-semibold">{invoice.paymentDetails?.accountNumber || 'N/A'}</span>
                                    </div>
                                    <div className="col-span-2">
                                        <span className="block text-xs text-dim-500">Account Name</span>
                                        <span className="font-semibold">{invoice.paymentDetails?.accountName || firmDetails.name}</span>
                                    </div>
                                </div>
                            </div>
                            <p className="text-center text-xs text-dim-400 mt-8">Thank you for your business.</p>
                        </div>

                    </div>
                </div>
            </div>

            {/* UX-22: the audited retirement path — same modal, same
                reason-required contract as the invoice list. */}
            {voidModal && (
                <VoidInvoiceModal
                    invoice={invoice}
                    mode={voidModal}
                    onClose={() => setVoidModal(null)}
                    onConfirm={voidModal === 'void' ? handleVoidInvoice : handleReinstateInvoice}
                />
            )}
        </div>
    );
};

export const InvoiceDetailView: React.FC = () => (
    <ErrorBoundary>
        <InvoiceDetailViewContent />
    </ErrorBoundary>
);
