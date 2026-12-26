import React, { useState } from 'react';
import { Invoice, FirmDetails, Contact } from '../../types';
import { PrinterIcon, ZoomInIcon, ZoomOutIcon } from '../../constants';
import { generateReceiptPdf } from '../../services/reportGenerator';
import { formatNaira } from '../../utils/formatting';
import NairaSymbol from '../NairaSymbol';
import Tooltip from '../Tooltip';
import { Breadcrumbs } from '../Breadcrumbs';
import { useUI } from '../../contexts/UIContext';
import { useFinanceState } from '../../contexts/FinanceContext';
import { useCoreState } from '../../contexts/CoreContext';
import { Skeleton } from '../ui/Skeleton';
import { useMatterState } from '../../contexts/MatterContext';
import ErrorBoundary from '../ErrorBoundary';

const ReceiptDetailViewContent: React.FC = () => {
  const { financeState } = useFinanceState();
  const { coreState, isDataLoaded } = useCoreState();
  const { matterState } = useMatterState();
  const { navigateTo, selectedId: invoiceId } = useUI();

  const invoice = financeState.invoices.find((i: any) => i.id === invoiceId);
  const firmDetails = coreState.firmDetails;
  // Robust client lookup: handle rent receipts where client.id may be 'tenant-legacy' or 'tenant'
  const client = invoice ? (() => {
    const invClient = invoice.client;
    if (!invClient) return null;
    // Try exact contact lookup first
    const found = matterState.contacts.find((c: any) => c.id === invClient.id);
    if (found) return found;
    // For rent receipts with non-contact IDs, try matching by name or email
    if (invClient.id === 'tenant-legacy' || invClient.id === 'tenant' || invClient.id === 'firm-general') {
      const byName = matterState.contacts.find((c: any) => 
        c.name === invClient.name || c.name?.toLowerCase() === invClient.name?.toLowerCase()
      );
      if (byName) return byName;
    }
    // Fallback: use the invoice's embedded client data (has name at minimum)
    return invClient;
  })() : null;

  // NOTE: All hooks must run BEFORE any conditional return (Rules of Hooks).
  // Previously, `if (!invoice) return (...)` was placed BEFORE useState(zoom),
  // causing a "Rendered fewer hooks than expected" crash.
  const [zoom, setZoom] = useState(0.85);
  const handleZoomIn = () => setZoom(z => Math.min(z + 0.05, 1.5));
  const handleZoomOut = () => setZoom(z => Math.max(z - 0.05, 0.5));

  // CRO-AUDIT parity with InvoiceDetailView: distinguish "still loading"
  // from "not found". A deep-linked receipt used to flash "Receipt not
  // found" while the finance store hydrated.
  if (!invoice && !isDataLoaded) return (
    <div className="h-full flex flex-col items-center justify-center text-slate-400 p-8">
      <div className="w-full max-w-2xl space-y-4">
        <Skeleton variant="text" className="h-8 w-1/3" />
        <Skeleton variant="text" className="h-32" />
        <Skeleton variant="text" className="h-48" />
      </div>
      <p className="text-sm text-slate-400 mt-4">Loading receipt…</p>
    </div>
  );

  if (!invoice) return (
    <div className="h-full flex flex-col items-center justify-center text-slate-400 p-8 gap-3">
      <p className="text-lg font-medium">Receipt not found</p>
      <button onClick={() => navigateTo('billing')} className="px-4 py-2 text-xs font-bold uppercase tracking-widest bg-slate-100 dark:bg-zinc-800 rounded-lg hover:bg-slate-200 transition-colors">
        ← Back to Accounts
      </button>
    </div>
  );

  const onGoBack = () => navigateTo('invoiceDetail', invoice.id);
  // Guard against missing lineItems (legacy invoices, rent receipts).
  // FIX: the receipt total previously summed ONLY lineItems — excluding
  // VAT (taxAmount) — so any taxed invoice printed a receipt that
  // understated the amount paid while still claiming "paid in full".
  // Precedence: total_amount (if stored) > subTotal + VAT > lineItems sum + VAT.
  const lineItemsTotal = (invoice.lineItems || []).reduce((sum: number, item: any) => sum + (item.total || 0), 0);
  const totalAmount = typeof (invoice as any).total_amount === 'number'
    ? (invoice as any).total_amount
    : (typeof (invoice as any).subTotal === 'number' ? (invoice as any).subTotal : lineItemsTotal)
      + (typeof (invoice as any).taxAmount === 'number' ? (invoice as any).taxAmount : 0);

  const headerTextColor = firmDetails.headerTextColor || '#111827';

  const handleDownloadPdf = async () => {
    if (client) {
      await generateReceiptPdf(invoice, firmDetails, client as any);
    } else {
      // Generate PDF with invoice's embedded client data as fallback
      await generateReceiptPdf(invoice, firmDetails, (invoice.client || { name: 'Tenant' }) as any);
    }
  };

  const dateOptions: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' };
  const formattedPaidDate = invoice.paidDate ? new Date(invoice.paidDate).toLocaleDateString('en-GB', dateOptions) : 'N/A';
  const formattedIssueDate = new Date(invoice.issueDate).toLocaleDateString('en-GB', dateOptions);

  return (
    <div className="h-full flex flex-col bg-slate-100 dark:bg-zinc-900 relative overflow-hidden">
      {/* Top Bar */}
      <div className="flex-shrink-0 flex items-center justify-between px-6 py-4 bg-white dark:bg-zinc-800 border-b border-slate-200 dark:border-zinc-700 z-20">
        <Breadcrumbs items={[
          { label: 'Accounts', onClick: () => navigateTo('billing') },
          { label: invoice.invoiceNumber, onClick: onGoBack },
          { label: 'Receipt' }
        ]} />
        <div className="flex items-center gap-2">
          <Tooltip text="Zoom Out"><button onClick={handleZoomOut} className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-zinc-700 text-slate-500"><ZoomOutIcon className="w-5 h-5" /></button></Tooltip>
          <span className="text-xs font-mono text-slate-400 w-12 text-center">{Math.round(zoom * 100)}%</span>
          <Tooltip text="Zoom In"><button onClick={handleZoomIn} className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-zinc-700 text-slate-500"><ZoomInIcon className="w-5 h-5" /></button></Tooltip>
          <div className="h-6 w-px bg-slate-200 dark:border-zinc-700 mx-2"></div>
          <button onClick={handleDownloadPdf} className="flex items-center gap-2 px-3 py-2 bg-white dark:bg-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-600 text-slate-700 dark:text-zinc-200 border border-slate-200 dark:border-zinc-600 rounded-lg font-medium text-sm transition-colors shadow-sm">
            <PrinterIcon className="w-4 h-4" />
            PDF
          </button>
          <div className="h-6 w-px bg-slate-200 dark:border-zinc-700 mx-2"></div>
          <button onClick={onGoBack} className="text-sm font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition-colors">
            Back to Invoice
          </button>
        </div>
      </div>

      {/* Preview Area */}
      <div className="flex-grow overflow-auto bg-slate-200/50 dark:bg-zinc-900 flex justify-center p-8">
        <div
          className="paper-surface shadow-2xl dark:ring-1 dark:ring-white/10 transition-transform duration-200 origin-top relative"
          style={{
            width: '210mm',
            minHeight: '297mm',
            transform: `scale(${zoom})`,
          }}
        >
          {/* Letterhead Background Image (Absolute Positioned) */}
          {firmDetails.letterheadUrl && (
            <img
              src={firmDetails.letterheadUrl}
              alt="Letterhead"
              className="absolute inset-0 w-full h-full object-cover z-0 pointer-events-none"
            />
          )}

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
                <p className="text-xs font-bold text-dim-500 uppercase tracking-wider mb-2">Received From</p>
                <p className="font-bold text-dim-900 text-lg truncate">{client?.name}</p>
                {(client as any)?.address && <p className="text-sm text-dim-600 whitespace-pre-line mt-1">{(client as any).address}</p>}
              </div>
              <div className="text-right">
                <h1 className="text-4xl font-bold text-dim-900 mb-2">RECEIPT</h1>
                <p className="text-sm text-dim-500">For Invoice: <span className="font-semibold text-dim-900">{invoice.invoiceNumber}</span></p>
              </div>
            </div>

            <div className="mb-8">
              <table className="min-w-full text-sm">
                <tbody>
                  <tr className="border-y border-dim-100">
                    <td className="py-4 font-semibold text-dim-500 w-1/3">Payment Date</td>
                    <td className="py-4 text-left font-medium text-dim-900">{formattedPaidDate}</td>
                  </tr>
                  <tr className="border-b border-dim-100">
                    <td className="py-4 font-semibold text-dim-500">Original Invoice Date</td>
                    <td className="py-4 text-left font-medium text-dim-900">{formattedIssueDate}</td>
                  </tr>
                  <tr className="border-b border-dim-100">
                    <td className="py-4 font-semibold text-dim-500">For Matter</td>
                    <td className="py-4 text-left font-medium text-dim-900">{invoice.matter?.title || 'N/A'}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="bg-slate-50 p-8 rounded-lg text-center border border-slate-100 my-8">
              <p className="text-sm font-bold text-slate-400 uppercase tracking-wider mb-2">Total Amount Paid</p>
              <p className="text-4xl font-bold text-slate-900"><NairaSymbol />{formatNaira(totalAmount)}</p>
            </div>

            <div className="mt-auto pt-12">
              <div className="text-center">
                <hr className="border-dim-100 mb-8 w-1/2 mx-auto" />
                <p className="text-sm text-dim-400 italic">
                  Thank you for your payment. This receipt confirms that the balance for invoice {invoice.invoiceNumber} has been paid in full.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const ReceiptDetailView: React.FC = () => (
    <ErrorBoundary>
        <ReceiptDetailViewContent />
    </ErrorBoundary>
);
