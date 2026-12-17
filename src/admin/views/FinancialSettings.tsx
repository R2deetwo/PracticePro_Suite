/**
 * FinancialSettings — Founder App centralized financial hub.
 *
 * Single source of truth for PracticePro Systems Limited's corporate bank
 * account. Used by ALL manual bank transfer checkouts across Vega, Atrium,
 * Komplete, and add-on purchases.
 *
 * When the founder updates the bank details here, changes write instantly
 * to the organization_payout_details table. All checkout components
 * across the platform read from this table via getOrgPayoutDetails.
 *
 * 2026-12-16 (founder payment account workstream) — this view is now the
 * complete configuration surface for the platform's receiving account:
 *  - Status toggle: pause/resume bank-transfer acceptance without editing
 *    the details (setOrgPayoutAccountEnabled). Paused = every checkout
 *    shows the honest "Payment account not configured" notice again.
 *  - Currency + billing notes: saved with the account and rendered at
 *    checkout under the transfer details.
 *  - Paystack rail status: whether card payments are live (env-gated) —
 *    the other payment rail payers may see.
 *  - Live preview: exactly what a payer sees on the Confirm Plan screen.
 *
 * GRACE PERIOD: Active checkout sessions in a user's browser may retain
 * their rendered modal state for ~2 minutes (due to React query caching).
 * New checkouts or refreshed views pull the new details immediately.
 */
import React, { useState, useEffect } from 'react';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useFounderAuth, useFounderToast } from '../FounderContexts';

const CARD = 'bg-white dark:bg-zinc-800 rounded-2xl border border-slate-200 dark:border-zinc-700 p-5 shadow-sm';
const LABEL = 'text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-widest';
const INPUT = 'w-full px-3 py-2 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-lg text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-primary-500';

export const FinancialSettings: React.FC = () => {
  const { currentUser, bearerToken } = useFounderAuth();
  const { addToast } = useFounderToast();

  // Founder-only status read — distinguishes "paused" from "never
  // configured" (the checkout query returns null for both by design).
  // Carries the latest saved details even when paused, so the form is
  // editable without re-typing.
  const status = useQuery(api.myFunctions.getOrgPayoutConfigStatus, { sessionToken: (bearerToken ?? undefined) });
  const updateDetails = useMutation(api.myFunctions.updateOrgPayoutDetails);
  const setEnabled = useMutation(api.myFunctions.setOrgPayoutAccountEnabled);

  // Paystack rail — env-gated server-side (PAYSTACK_ENABLED + keys).
  const paystack = useQuery(api.paystack.isPaystackActive, {});

  const hasConfig = status?.hasConfig === true;
  const acceptingTransfers = status?.enabled === true;

  const [corporateName, setCorporateName] = useState('PracticePro Systems Limited');
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountName, setAccountName] = useState('');
  const [currency, setCurrency] = useState<'NGN' | 'USD'>('NGN');
  const [billingNotes, setBillingNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isToggling, setIsToggling] = useState(false);

  // Load existing details into the form
  useEffect(() => {
    if (status?.details) {
      setCorporateName(status.details.corporateName || 'PracticePro Systems Limited');
      setBankName(status.details.bankName || '');
      setAccountNumber(status.details.accountNumber || '');
      setAccountName(status.details.accountName || '');
      setCurrency(status.details.currency === 'USD' ? 'USD' : 'NGN');
      setBillingNotes(status.details.billingNotes || '');
    }
  }, [status]);

  const handleSave = async () => {
    if (!currentUser?.email) return;

    // Validate NUBAN
    if (!/^\d{10}$/.test(accountNumber)) {
      addToast('Account number must be exactly 10 digits (NUBAN).', { type: 'error' });
      return;
    }
    if (!bankName.trim() || !accountName.trim()) {
      addToast('Please fill in all fields.', { type: 'error' });
      return;
    }

    setIsSaving(true);
    try {
      await updateDetails({
        corporateName,
        bankName: bankName.trim(),
        accountNumber,
        accountName: accountName.trim(),
        currency,
        billingNotes: billingNotes.trim() || undefined,
        founderEmail: currentUser.email,
        // 2026-11-20 fix: this call omitted the bearer, so the backend's
        // strict founder auth (resolveCaller rejects caller-supplied email
        // without a session) refused EVERY save with "Unauthenticated".
        // The load above already passed it; the save now does too.
        sessionToken: (bearerToken ?? undefined),
      });
      addToast('Bank details updated. All new checkouts will use these details.', { type: 'success' });
    } catch (e: any) {
      addToast(e?.message || 'Failed to update bank details.', { type: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleTransfers = async () => {
    if (!currentUser?.email || !hasConfig || isToggling) return;
    const next = !acceptingTransfers;
    setIsToggling(true);
    try {
      await setEnabled({
        enabled: next,
        founderEmail: currentUser.email,
        sessionToken: (bearerToken ?? undefined),
      });
      addToast(
        next
          ? 'Bank transfers resumed — checkouts now show your account details.'
          : 'Bank transfers paused — checkouts now show the "not configured" notice.',
        { type: 'success' },
      );
    } catch (e: any) {
      addToast(e?.message || 'Failed to update transfer status.', { type: 'error' });
    } finally {
      setIsToggling(false);
    }
  };

  // ─── Status pill ─────────────────────────────────────────────────────
  const statusPill = !hasConfig
    ? { text: 'Not configured', cls: 'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300' }
    : acceptingTransfers
      ? { text: 'Accepting transfers', cls: 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300' }
      : { text: 'Paused', cls: 'bg-slate-200 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300' };

  return (
    <div className="h-full overflow-y-auto custom-scrollbar bg-slate-50 dark:bg-zinc-900 pb-20">
      {/* Header */}
      <div style={{ paddingTop: "max(1rem, env(safe-area-inset-top))" }}
        className="sticky top-0 z-30 glass flex-shrink-0 py-4 px-4 sm:px-6 lg:px-8 shadow-sm border-b border-slate-200 dark:border-zinc-700 mb-6">
        <div className="flex items-center justify-between gap-3 max-w-2xl mx-auto">
          <div>
            <h2 className="text-xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">Financial Hub</h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-zinc-400 mt-0.5">
              Receiving account configuration — single source of truth for all checkout payments
            </p>
          </div>
          <span className={`flex-shrink-0 px-2.5 py-1 rounded-md text-2xs font-black uppercase tracking-widest ${statusPill.cls}`}>
            {statusPill.text}
          </span>
        </div>
      </div>

      <div className="max-w-2xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Bank Transfer Acceptance — pause/resume without re-typing */}
        <div className={CARD + ' mb-4'}>
          <p className={LABEL + ' mb-3'}>Bank Transfer Acceptance</p>
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                {acceptingTransfers ? 'Payers can see your transfer details' : hasConfig ? 'Transfers paused' : 'No account saved yet'}
              </p>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                {acceptingTransfers
                  ? 'Every Confirm Plan / subscription checkout shows this account and a working confirmation path.'
                  : hasConfig
                    ? 'Checkouts show the honest "Payment account not configured" notice. Your saved details are kept — resume with one tap.'
                    : 'Save your receiving account below, then turn acceptance on.'}
              </p>
            </div>
            <button
              role="switch"
              aria-checked={acceptingTransfers}
              aria-label={acceptingTransfers ? 'Pause bank transfer acceptance' : 'Resume bank transfer acceptance'}
              onClick={handleToggleTransfers}
              disabled={!hasConfig || isToggling || !status}
              className={`relative flex-shrink-0 w-12 h-7 rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 ${
                acceptingTransfers ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-zinc-600'
              } ${(!hasConfig || isToggling || !status) ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}
            >
              <span className={`absolute top-0.5 left-0.5 w-6 h-6 rounded-full bg-white shadow transition-transform ${acceptingTransfers ? 'translate-x-5' : ''}`} />
            </button>
          </div>
          {status?.details && (
            <p className="text-3xs text-slate-400 dark:text-zinc-500 mt-3">
              Last updated {new Date(status.details.updatedAt).toLocaleString()} by {status.details.updatedBy}
            </p>
          )}
        </div>

        {/* Corporate Identity */}
        <div className={CARD + ' mb-4'}>
          <p className={LABEL + ' mb-3'}>Corporate Identity</p>
          <div>
            <label className="block text-xs font-bold text-slate-500 dark:text-zinc-400 mb-1">Official Corporate Name</label>
            <input
              type="text"
              value={corporateName}
              onChange={e => setCorporateName(e.target.value)}
              className={INPUT}
              placeholder="PracticePro Systems Limited"
            />
            <p className="text-3xs text-slate-400 dark:text-zinc-500 mt-1">
              Locked to the registered corporate entity. Changes here propagate to all checkout flows.
            </p>
          </div>
        </div>

        {/* Bank Account Details */}
        <div className={CARD + ' mb-4'}>
          <p className={LABEL + ' mb-3'}>Bank Account Details</p>
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-bold text-slate-500 dark:text-zinc-400 mb-1">Bank Name</label>
              <input
                type="text"
                value={bankName}
                onChange={e => setBankName(e.target.value)}
                className={INPUT}
                placeholder="e.g. Providus Bank"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-500 dark:text-zinc-400 mb-1">Account Number (NUBAN)</label>
              <input
                type="text"
                value={accountNumber}
                onChange={e => setAccountNumber(e.target.value.replace(/\D/g, '').slice(0, 10))}
                className={INPUT + ' font-mono'}
                placeholder="0000000000"
                maxLength={10}
              />
              <p className="text-3xs text-slate-400 dark:text-zinc-500 mt-1">
                Must be exactly 10 digits (Nigerian NUBAN format).
              </p>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-500 dark:text-zinc-400 mb-1">Account Name</label>
              <input
                type="text"
                value={accountName}
                onChange={e => setAccountName(e.target.value)}
                className={INPUT}
                placeholder="PracticePro Systems Limited"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-500 dark:text-zinc-400 mb-1">Currency</label>
              <select
                value={currency}
                onChange={e => setCurrency(e.target.value === 'USD' ? 'USD' : 'NGN')}
                className={INPUT}
              >
                <option value="NGN">Nigerian Naira (NGN ₦)</option>
                <option value="USD">US Dollar (USD $ — domiciliary)</option>
              </select>
              <p className="text-3xs text-slate-400 dark:text-zinc-500 mt-1">
                Plan prices are quoted in Naira. Choose USD only if this account is a domiciliary account — checkout will label the currency so payers are not misled.
              </p>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-500 dark:text-zinc-400 mb-1">
                Billing Notes <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <textarea
                value={billingNotes}
                onChange={e => setBillingNotes(e.target.value.slice(0, 300))}
                className={INPUT + ' min-h-[72px] resize-y'}
                placeholder="Shown to payers under the account details — e.g. “Use your workspace name as the transfer narration.”"
                maxLength={300}
              />
              <p className="text-3xs text-slate-400 dark:text-zinc-500 mt-1 text-right">{billingNotes.length}/300</p>
            </div>
          </div>
        </div>

        {/* Save Button */}
        <button
          onClick={handleSave}
          disabled={isSaving}
          className="w-full py-3 bg-primary-600 hover:bg-primary-700 text-white rounded-md text-sm font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 shadow-md"
        >
          {isSaving ? (
            <>
              <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              Saving...
            </>
          ) : (
            <>
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
              Update Bank Details
            </>
          )}
        </button>

        {/* Paystack card rail — the other payment path payers may see */}
        <div className={CARD + ' mt-4'}>
          <p className={LABEL + ' mb-3'}>Card Payments (Paystack)</p>
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                {paystack === undefined ? 'Checking…' : paystack?.active ? 'Live' : 'Offline'}
              </p>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                {paystack?.active
                  ? 'Payers can choose "Pay with Card" at checkout — the subscription activates automatically when Paystack confirms.'
                  : 'The card option is hidden at checkout; payers see bank transfer only. Enabled via the Convex environment (PAYSTACK_ENABLED=true + Paystack keys).'}
              </p>
            </div>
            <span className={`flex-shrink-0 px-2.5 py-1 rounded-md text-2xs font-black uppercase tracking-widest ${
              paystack?.active
                ? 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-slate-200 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300'
            }`}>
              {paystack === undefined ? '—' : paystack?.active ? 'Live' : 'Offline'}
            </span>
          </div>
        </div>

        {/* What payers see — live preview of the checkout transfer card */}
        {hasConfig && acceptingTransfers && bankName && accountNumber && accountName && (
          <div className={CARD + ' mt-4'}>
            <p className={LABEL + ' mb-3'}>What Payers See At Checkout</p>
            <div className="bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-lg p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-2xs font-bold text-slate-400 uppercase">Bank</p>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">{bankName}</p>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-2xs font-bold text-slate-400 uppercase">Account Number</p>
                  <p className="text-sm font-mono font-bold text-slate-900 dark:text-white tracking-wider">{accountNumber}</p>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-2xs font-bold text-slate-400 uppercase">Account Name</p>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">{accountName}</p>
                </div>
                {currency === 'USD' && (
                  <span className="px-2 py-0.5 rounded-md bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 text-2xs font-black uppercase tracking-widest">USD</span>
                )}
              </div>
              {billingNotes.trim() && (
                <div className="pt-2 border-t border-slate-200 dark:border-zinc-700">
                  <p className="text-2xs font-bold text-slate-400 uppercase mb-1">Notes</p>
                  <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">{billingNotes}</p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Info Note */}
        <div className="mt-4 p-3 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg">
          <p className="text-xs text-blue-700 dark:text-blue-400 font-medium leading-relaxed">
            These details are used by ALL manual bank transfer checkouts across Vega, Atrium, Komplete, and add-on purchases. Users see them when they select "Bank Transfer" as a payment method. Changes take effect immediately for new checkout sessions — no redeploy needed.
          </p>
        </div>
      </div>
    </div>
  );
};
