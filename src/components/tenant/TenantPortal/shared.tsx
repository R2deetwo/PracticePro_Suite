/**
 * TenantPortal/shared — icons, helpers, types, error boundary shared by all
 * portal tabs. Extracted from TenantPortal.tsx (P5 monolith split, 2026-09-14).
 */
import React from 'react';
import { ExclamationTriangleIcon } from '../../../constants';
import { formatNaira as formatNairaShared } from '../../../utils/formatting';

// ─── Local Icons ──────────────────────────────────────────────────────────────
export const ReceiptIconLocal: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z" />
    <path d="M8 7h8" /><path d="M8 11h8" /><path d="M8 15h5" />
  </svg>
);

export const WrenchIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
  </svg>
);

// Waste Management icon (trash can)
export const TrashIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    <line x1="10" y1="11" x2="10" y2="17" />
    <line x1="14" y1="11" x2="14" y2="17" />
  </svg>
);

export const ChatIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
  </svg>
);

export const SunIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
  </svg>
);

export const MoonIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
  </svg>
);

export const UploadIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
  </svg>
);

export const PaperclipIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>
  </svg>
);

export const XCircleIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>
  </svg>
);

export const SendIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>
  </svg>
);

export const PrinterIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <polyline points="6 9 6 2 18 2 18 9" /><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><rect x="6" y="14" width="12" height="8" />
  </svg>
);

export const FolderOpenIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
  </svg>
);

export const ShieldCheckIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="M9 12l2 2 4-4" />
  </svg>
);


// ─── Helpers ─────────────────────────────────────────────────────────────────
// Uses the canonical formatNaira from utils/formatting.ts with withSymbol:true
// for portal contexts where the NairaSymbol component isn't available.
export const formatNaira = (amount: number) => formatNairaShared(amount, { withSymbol: true });

export const formatDate = (ts: number) => {
  const d = new Date(ts);
  return d.toLocaleDateString('en-NG', { year: 'numeric', month: 'short', day: 'numeric' });
};

// ─── Tab Type ─────────────────────────────────────────────────────────────────
// 2026-12-16 (owner brief §2): 'directory' — the Residents' Portal Estate
// Directory (who to contact, and for what, with one-tap call/WhatsApp).
export type TabId = 'dashboard' | 'notices' | 'directory' | 'ledger' | 'receipts' | 'maintenance' | 'messages' | 'payments' | 'documents' | 'visitors' | 'security' | 'community';

// ─── Tab Error Boundary ────────────────────────────────────────────────────────
// Catches rendering errors in individual tabs so a broken tab doesn't crash
// the entire portal. Shows a retry UI with a "Try Again" button.
// CRASH-FIX (owner report: "Visitors — Something Went Wrong" looping):
// 1. "Try Again" previously only reset the boundary state, but Convex
//    useQuery re-THROWS the stored query error during the next render, so
//    the tab re-crashed instantly. The retry now also bumps a `key` on the
//    children wrapper, forcing a full remount so queries re-subscribe fresh.
// 2. VMS entitlement errors thrown by getResidentTokens
//    (VMS_ADDON_REQUIRED / VMS_NOT_ENABLED / VMS_NOT_AVAILABLE /
//    VMS_TRIAL_EXPIRED) — the backend comment says "the resident portal maps
//    the error to its disabled state"; when an `entitlementFallback` is
//    supplied (the Visitors tab passes one), those errors render the
//    graceful disabled state instead of the crash screen.
const VMS_ENTITLEMENT_ERROR_RE = /VMS_ADDON_REQUIRED|VMS_NOT_ENABLED|VMS_NOT_AVAILABLE|VMS_TRIAL_EXPIRED/;

export class TabErrorBoundary extends React.Component<
  { tabName: string; children: React.ReactNode; entitlementFallback?: React.ReactNode },
  { hasError: boolean; error: Error | null; retryCount: number }
> {
  constructor(props: any) {
    super(props);
    this.state = { hasError: false, error: null, retryCount: 0 };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error(`[TabErrorBoundary] Error in ${this.props.tabName} tab:`, error, info);
  }

  render() {
    if (this.state.hasError) {
      // Map VMS entitlement errors to the graceful disabled state (no crash).
      const message = this.state.error?.message || '';
      if (this.props.entitlementFallback && VMS_ENTITLEMENT_ERROR_RE.test(message)) {
        return this.props.entitlementFallback;
      }
      return (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <div className="w-14 h-14 rounded-2xl bg-rose-50 dark:bg-rose-900/20 flex items-center justify-center mb-4">
            <ExclamationTriangleIcon className="w-7 h-7 text-rose-500" />
          </div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white mb-2">
            {this.props.tabName} — Something Went Wrong
          </h3>
          <p className="text-sm text-slate-500 dark:text-zinc-400 max-w-md mb-4">
            This section encountered an error. Try refreshing, or contact your property manager if the problem persists.
          </p>
          <button
            onClick={() => this.setState(s => ({ hasError: false, error: null, retryCount: (s.retryCount || 0) + 1 }))}
            className="px-5 py-2.5 rounded-lg bg-emerald-600 text-white font-bold text-sm hover:bg-emerald-700 transition-colors"
          >
            Try Again
          </button>
        </div>
      );
    }
    // key={retryCount}: a retry REMOUNTS the subtree so Convex useQuery
    // subscriptions are rebuilt from scratch instead of re-throwing the
    // stale stored error.
    return <React.Fragment key={this.state.retryCount}>{this.props.children}</React.Fragment>;
  }
}
