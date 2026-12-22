
import React, { useState } from 'react';
import { CheckCircleIcon, ClipboardIcon } from '../../constants';
import { Building as BuildingLibraryIcon, CreditCard as CreditCardIcon } from 'lucide-react';
import { formatNaira } from '../../utils/formatting';
import NairaSymbol from '../NairaSymbol';
import { useCoreState } from '../../contexts/CoreContext';
import { useQuery, useAction, useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { UserRole } from '../../types';
import { Button, Input, Select, Textarea } from '../ui';
// CENTRAL EMAIL REGISTRY (2026-12-22): billing contact from the registry.
import { billingAddress } from '../../config/functionalContacts';

interface PaymentGatewayModalProps {
  amount: number;
  email: string;
  title: string;
  description?: string;
  invoiceId?: string;
  onSuccess: () => void;
  onClose: () => void;
  // CRO AUDIT Track A — A4: when true, ALWAYS use PracticePro's Providus Bank
  // account (never the firm's own bankAccounts[0]). Used for subscription
  // upgrades where the payment goes to PracticePro, not the firm itself.
  forcePracticeProAccount?: boolean;
  // CRO AUDIT Track A — A3: subscription context. When provided, the modal
  // calls createSubscriptionRequest (instead of just showing a confirmation)
  // and passes firmId/plan/billingInterval to Paystack for webhook activation.
  subscriptionContext?: {
    requestedPlan: string;
    billingInterval: 'monthly' | 'annual';
    firmId: string;
    // REVENUE-LEAK FIX (#9): target product for Komplete→single-product
    // downgrades — 'property' (Atrium) or 'legal' (Vega). Recorded on the
    // request row so approval flips firm.product, not just the plan.
    requestedProduct?: 'property' | 'legal';
  };
  // ─── V2 (V-FIN-12): the honest invoice path. When the client confirms a
  //    bank transfer for an INVOICE, this callback performs the REAL
  //    notification to the firm (a portal message). Without it the old flow
  //    spun for 800ms and showed "Payment Reported" while recording
  //    NOTHING. If no callback is wired, the confirm step is not offered —
  //    instructions only, no fabricated confirmation.
  onPaymentReport?: () => Promise<void>;
  // The firm's real bank details for THIS invoice (projected server-side);
  // portal users have no firm settings loaded, so the modal must not fall
  // back to placeholder accounts for client payments.
  bankDetailsOverride?: { bankName?: string | null; accountNumber?: string | null; accountName?: string | null } | null;
}

const PaymentGatewayModal: React.FC<PaymentGatewayModalProps> = ({
  amount, email, title, description, invoiceId, onSuccess, onClose,
  forcePracticeProAccount = false,
  subscriptionContext,
  onPaymentReport,
  bankDetailsOverride,
}) => {
  const [step, setStep] = useState<'instructions' | 'confirming' | 'confirmed' | 'card_redirect'>('instructions');
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);
  const [isProcessingCard, setIsProcessingCard] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [transactionReference, setTransactionReference] = useState<string | null>(null);
  const { coreState } = useCoreState();
  const { currentUser, bearerToken } = useAuth();

  // CRO AUDIT Track A — mutation to create a subscription request (replaces
  // the broken flow where the client immediately flipped firm.subscriptionPlan).
  const createSubscriptionRequest = useMutation(api.myFunctions.createSubscriptionRequest);

  // Check if Paystack (online card payments) is active
  const paystackStatus = useQuery(api.paystack.isPaystackActive, {});
  const isCardPaymentActive = paystackStatus?.active === true;

  // Mutation to initiate Paystack payment
  const initiatePayment = useAction(api.paystack.initiateClientPayment);

  // Get bank details from firm settings, with PracticePro corporate defaults.
  // For plan upgrades/subscriptions, the payment goes to PracticePro Systems Ltd,
  // not the firm's own bank account.
  // CRO AUDIT FIX (A4): when forcePracticeProAccount=true (subscription upgrades),
  // ALWAYS use PracticePro's account — never fall back to firm.bankAccounts[0].
  const bankAccounts = coreState.firmDetails?.bankAccounts;
  const primaryBank = (!forcePracticeProAccount && bankAccounts && bankAccounts.length > 0) ? bankAccounts[0] : null;

  // P0 AUDIT FIX (2026-12-10): PracticePro's corporate account comes from the
  // server-configured organization_payout_details table (maintained in Founder
  // → Financial Settings) — NEVER from a hardcoded fallback. The old
  // PRACTICEPRO_BANK constant showed account number 0000000000 to paying
  // customers as the transfer destination. When no active payout config
  // exists (and no firm/override account applies) the modal now shows an
  // honest "not configured" notice instead of fake bank details.
  const payoutConfig = useQuery(
    api.myFunctions.getOrgPayoutDetails,
    forcePracticeProAccount ? { sessionToken: (bearerToken ?? undefined) } : 'skip',
  );
  const platformBank =
    forcePracticeProAccount && payoutConfig?.accountNumber
      ? {
          bankName: String(payoutConfig.bankName || ''),
          accountNumber: String(payoutConfig.accountNumber || ''),
          accountName: String(payoutConfig.accountName || ''),
        }
      : null;

  // Founder payment account context (2026-12-16): the Financial Hub can
  // save the receiving currency (USD marks a domiciliary account) and
  // billing notes — both render under the transfer details so payers get
  // complete instructions. Platform-account only: invoice overrides and
  // firm accounts carry no such fields.
  const platformCurrency =
    forcePracticeProAccount && payoutConfig?.currency ? String(payoutConfig.currency) : null;
  const platformBillingNotes =
    forcePracticeProAccount && payoutConfig?.billingNotes ? String(payoutConfig.billingNotes).trim() : '';

  // Founder dead-end lift: a Founder viewing the not-configured notice gets
  // an INLINE quick-configure form (role-gated — payers never see it) that
  // saves the receiving account straight to organization_payout_details.
  // The getOrgPayoutDetails query is reactive: the moment the save lands,
  // this very checkout re-renders into the working transfer card. The full
  // configuration surface (pause/resume, preview, Paystack status) stays in
  // the Founder app's Financial Hub.
  const isFounderViewer = currentUser?.role === UserRole.Founder;

  // Effective account: invoice override (the FIRM's projected account for
  // this invoice) → the firm's own configured account → the platform payout
  // account for subscription flows. If none resolves, bankConfigured is false
  // and the transfer UI is replaced by the not-configured notice.
  const effectiveBank = bankDetailsOverride?.accountNumber
    ? bankDetailsOverride
    : primaryBank?.accountNumber
      ? primaryBank
      : platformBank;
  const bankName = effectiveBank?.bankName || '';
  const accountNumber = effectiveBank?.accountNumber || '';
  const accountName = effectiveBank?.accountName || '';
  const bankConfigured = !!(effectiveBank && effectiveBank.accountNumber);
  // While the platform payout config is still loading, neither the card nor
  // the not-configured notice renders — a brief flash of "not configured"
  // followed by real details would look broken.
  const payoutLoading = forcePracticeProAccount && payoutConfig === undefined;
  const showNotConfigured = !bankConfigured && !payoutLoading;

  // CRO AUDIT Track A — generate a transaction reference client-side. The
  // backend validates that it starts with PP-{firmId}-.
  const generateReference = () => {
    const firmId = subscriptionContext?.firmId || coreState.firmDetails?.id || 'unknown';
    return `PP-${firmId}-${Date.now()}`;
  };

  const handleConfirmPayment = async () => {
    setStep('confirming');
    setReportError(null);

    // CRO AUDIT Track A — if this is a subscription upgrade, call the new
    // createSubscriptionRequest mutation (writes a pending row, doesn't flip
    // the plan).
    if (subscriptionContext) {
      try {
        const ref = generateReference();
        const result = await createSubscriptionRequest({
          requestedPlan: subscriptionContext.requestedPlan,
          requestedProduct: subscriptionContext.requestedProduct,
          billingInterval: subscriptionContext.billingInterval,
          amount,
          transactionReference: ref,
          userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
        });
        setTransactionReference(ref);
        setStep('confirmed');
      } catch (err: any) {
        setReportError(err.message || 'Failed to record payment report. Please try again or contact support.');
        setStep('instructions');
      }
      return;
    }

    // V2 (V-FIN-12): invoice payments — the notification is REAL or the
    // confirmation never shows. The pre-V2 path faked it with a timeout.
    if (onPaymentReport) {
      try {
        await onPaymentReport();
        setStep('confirmed');
      } catch (err: any) {
        setReportError(err.message || 'Could not send the payment notification. Please try again or contact your legal team.');
        setStep('instructions');
      }
      return;
    }

    // No report channel wired: do not fabricate a confirmation.
    setStep('instructions');
  };

  const handlePayWithCard = async () => {
    setCardError(null);
    setIsProcessingCard(true);
    try {
      const result = await initiatePayment({
        invoiceId: invoiceId || `manual-${Date.now()}`,
        amount,
        email,
        userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
        // CRO AUDIT Track B — pass subscription context so the webhook can
        // activate the firm subscription when payment is confirmed.
        ...(subscriptionContext ? {
          firmId: subscriptionContext.firmId,
          plan: subscriptionContext.requestedPlan,
          billingInterval: subscriptionContext.billingInterval,
        } : {}),
      });
      // Redirect to Paystack's hosted checkout page
      if (result.authorizationUrl) {
        setStep('card_redirect');
        window.location.href = result.authorizationUrl;
      }
    } catch (err: any) {
      setCardError(err.message || 'Failed to initialize card payment. Please try bank transfer.');
    } finally {
      setIsProcessingCard(false);
    }
  };

  const handleFinish = () => {
    onSuccess();
    onClose();
  };

  // ─── Founder inline quick-configure (not-configured dead-end lift) ──
  const updatePayoutConfig = useMutation(api.myFunctions.updateOrgPayoutDetails);
  const [fBank, setFBank] = useState('');
  const [fAcct, setFAcct] = useState('');
  const [fName, setFName] = useState('');
  const [fCurrency, setFCurrency] = useState<'NGN' | 'USD'>('NGN');
  const [fNotes, setFNotes] = useState('');
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);

  const handleFounderSaveConfig = async () => {
    setConfigError(null);
    if (!/^\d{10}$/.test(fAcct)) {
      setConfigError('Account number must be exactly 10 digits (NUBAN).');
      return;
    }
    if (!fBank.trim() || !fName.trim()) {
      setConfigError('Bank name and account name are required.');
      return;
    }
    setIsSavingConfig(true);
    try {
      await updatePayoutConfig({
        corporateName: 'PracticePro Systems Limited',
        bankName: fBank.trim(),
        accountNumber: fAcct,
        accountName: fName.trim(),
        currency: fCurrency,
        billingNotes: fNotes.trim() || undefined,
        founderEmail: currentUser?.email || '',
        sessionToken: (bearerToken ?? undefined),
      });
      // The reactive getOrgPayoutDetails query refetches and this checkout
      // re-renders into the working transfer card — no further action.
    } catch (err: any) {
      setConfigError(err?.message || 'Failed to save the account. Try again, or configure it in the Founder app under Financials.');
    } finally {
      setIsSavingConfig(false);
    }
  };

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text).then(() => {
      // Quick visual feedback via the button is sufficient
    }).catch(() => {
      // Fallback — not critical
    });
  };

  return (
    <div className="bg-slate-50 dark:bg-zinc-900 p-6 flex flex-col items-center justify-center min-h-[400px]">
      {step === 'instructions' && (
        <div className="w-full max-w-sm space-y-6 animate-fade-in">
          {/* Header */}
          <div className="text-center mb-2">
            <div className="flex items-center justify-center gap-2 mb-2">
              <BuildingLibraryIcon className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">Payment</span>
            </div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">{title}</h3>
            {description && <p className="text-sm text-slate-500 mt-1">{description}</p>}
            <p className="text-2xl font-bold text-slate-900 dark:text-white mt-4"><NairaSymbol />{formatNaira(amount)}</p>
          </div>

          {reportError && (
            <div className="bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-lg p-3 text-sm text-red-700 dark:text-red-300">
              {reportError}
            </div>
          )}

          {/* Pay with Card (Paystack) — only shown if active */}
          {isCardPaymentActive && (
            <div className="space-y-3">
              <button
                onClick={handlePayWithCard}
                disabled={isProcessingCard}
                className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white font-bold rounded-lg shadow-lg transition-all transform hover:scale-[1.02] disabled:hover:scale-100 flex items-center justify-center gap-2"
              >
                {isProcessingCard ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    Initializing...
                  </>
                ) : (
                  <>
                    <CreditCardIcon className="w-5 h-5" />
                    Pay with Card
                  </>
                )}
              </button>
              {cardError && (
                <p className="text-xs text-red-600 dark:text-red-400 text-center">{cardError}</p>
              )}
              <div className="flex items-center gap-2">
                <div className="flex-grow border-t border-slate-200 dark:border-zinc-700"></div>
                <span className="text-2xs text-slate-400 uppercase font-bold">or</span>
                <div className="flex-grow border-t border-slate-200 dark:border-zinc-700"></div>
              </div>
            </div>
          )}

          {/* Bank Transfer Details — P0 AUDIT FIX: only rendered when a REAL
              account is configured (invoice override, the firm's own account,
              or the platform payout account). No account → honest notice. */}
          {bankConfigured ? (
          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-lg p-5 space-y-4">
            <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Transfer to this account</p>

            {/* Bank Name */}
            <div className="flex items-center justify-between group">
              <div>
                <p className="text-2xs font-bold text-slate-400 uppercase">Bank</p>
                <p className="text-sm font-bold text-slate-900 dark:text-white">{bankName}</p>
              </div>
              <button
                onClick={() => copyToClipboard(bankName, 'Bank name')}
                className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors opacity-60"
                title="Copy"
              >
                <ClipboardIcon className="w-4 h-4" />
              </button>
            </div>

            {/* Account Number */}
            <div className="flex items-center justify-between group">
              <div>
                <p className="text-2xs font-bold text-slate-400 uppercase">Account Number</p>
                <p className="text-sm font-mono font-bold text-slate-900 dark:text-white tracking-wider">{accountNumber}</p>
              </div>
              <button
                onClick={() => copyToClipboard(accountNumber, 'Account number')}
                className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors opacity-60"
                title="Copy"
              >
                <ClipboardIcon className="w-4 h-4" />
              </button>
            </div>

            {/* Account Name */}
            <div className="flex items-center justify-between group">
              <div>
                <p className="text-2xs font-bold text-slate-400 uppercase">Account Name</p>
                <p className="text-sm font-bold text-slate-900 dark:text-white">{accountName}</p>
              </div>
              <button
                onClick={() => copyToClipboard(accountName, 'Account name')}
                className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors opacity-60"
                title="Copy"
              >
                <ClipboardIcon className="w-4 h-4" />
              </button>
            </div>

            {/* Amount Reference */}
            <div className="pt-3 border-t border-slate-200 dark:border-zinc-700">
              <div className="flex items-center justify-between group">
                <div>
                  <p className="text-2xs font-bold text-slate-400 uppercase">Amount</p>
                  <p className="text-lg font-bold text-emerald-600 dark:text-emerald-400"><NairaSymbol />{formatNaira(amount)}</p>
                </div>
                <button
                  onClick={() => copyToClipboard(String(amount), 'Amount')}
                  className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors opacity-60"
                  title="Copy"
                >
                  <ClipboardIcon className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Receiving currency — USD marks a domiciliary account; the
                quoted plan price stays in Naira, so say so plainly. */}
            {platformCurrency === 'USD' && (
              <div className="pt-2 border-t border-slate-200 dark:border-zinc-700">
                <span className="inline-block px-2 py-0.5 rounded-md bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 text-2xs font-black uppercase tracking-widest">USD account</span>
                <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-1 leading-relaxed">
                  This account receives USD. The quoted price is in Naira — transfer the USD equivalent at the prevailing rate and note it in the narration.
                </p>
              </div>
            )}

            {/* Founder-set billing notes — saved in the Founder Financial
                Hub and shown here verbatim under the account details. */}
            {platformBillingNotes && (
              <div className="pt-2 border-t border-slate-200 dark:border-zinc-700">
                <p className="text-2xs font-bold text-slate-400 uppercase mb-1">Notes</p>
                <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">{platformBillingNotes}</p>
              </div>
            )}
          </div>
          ) : null}

          {/* Confirmation Checkbox — P0 AUDIT FIX: also gated on
              bankConfigured; a checkbox about "the account above" is
              meaningless when no account was shown. */}
          {bankConfigured && (
          <label className="flex items-start gap-3 cursor-pointer group">
            <input
              type="checkbox"
              checked={confirmChecked}
              onChange={(e) => setConfirmChecked(e.target.checked)}
              className="mt-1 w-4 h-4 rounded border-slate-300 dark:border-zinc-700 text-emerald-600 dark:text-emerald-400 focus:ring-emerald-500"
            />
            <span className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">
              I have transferred the exact amount to the account above. Confirming sends a notification to my legal team — it does not mark the invoice as paid.
            </span>
          </label>
          )}

          {/* Not-configured notice — replaces the fake bank-details card.
              Shown only when NO real account resolved for this payment (and
              the payout config query, if relevant, has finished loading). */}
          {showNotConfigured && (
            <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg p-5 space-y-2">
              <p className="text-sm font-bold text-amber-800 dark:text-amber-300">Payment account not configured</p>
              <p className="text-xs text-amber-700 dark:text-amber-400 leading-relaxed">
                {forcePracticeProAccount
                  ? (isFounderViewer
                    ? 'No PracticePro receiving account is configured yet, so this checkout cannot complete. Configure the account in the Founder Financial Hub — saving it lifts this block immediately for every payer, with no redeploy.'
                    : `No PracticePro payment account has been configured yet, so this transfer cannot be completed right now. Do not transfer money to any account shown elsewhere — you will not be charged anything at this step. Contact ${billingAddress()} to complete your subscription.`)
                  : 'No bank account is configured for this payment, so the transfer step cannot be completed right now. Contact your firm (or reply to the invoice) to arrange payment.'}
              </p>
              {/* Founder-only direct path out of the dead end: an INLINE
                  quick-configure form. Role-gated (payers never see it); the
                  reactive payout query lifts this checkout the moment the
                  save lands. Rendered with ui/ primitives — no new raw
                  elements in src/components. */}
              {forcePracticeProAccount && isFounderViewer && (
                <div className="pt-2 space-y-3 border-t border-amber-200 dark:border-amber-800">
                  <p className="text-xs font-bold text-amber-800 dark:text-amber-300 uppercase tracking-wider">Configure receiving account</p>
                  <p className="text-2xs text-amber-700 dark:text-amber-400 leading-relaxed">
                    Founder-only. Save PracticePro's receiving account right here — this checkout lifts immediately for every payer, with no redeploy. The full configuration surface (pause/resume, payer-view preview, card rail status) lives in the Founder app's Financial Hub.
                  </p>
                  <Input
                    label="Bank name"
                    value={fBank}
                    onChange={(e) => setFBank(e.target.value)}
                    placeholder="e.g. Providus Bank"
                  />
                  <Input
                    label="Account number (NUBAN)"
                    value={fAcct}
                    onChange={(e) => setFAcct(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="0000000000"
                    maxLength={10}
                    inputClassName="font-mono tracking-wider"
                  />
                  <Input
                    label="Account name"
                    value={fName}
                    onChange={(e) => setFName(e.target.value)}
                    placeholder="PracticePro Systems Limited"
                  />
                  <Select
                    label="Currency"
                    value={fCurrency}
                    onChange={(e) => setFCurrency(e.target.value === 'USD' ? 'USD' : 'NGN')}
                    options={[
                      { value: 'NGN', label: 'Nigerian Naira (NGN)' },
                      { value: 'USD', label: 'US Dollar (USD — domiciliary)' },
                    ]}
                  />
                  <Textarea
                    label="Billing notes (optional)"
                    value={fNotes}
                    onChange={(e) => setFNotes(e.target.value.slice(0, 300))}
                    maxLength={300}
                    placeholder="Shown to payers under the account details — e.g. use your workspace name as the transfer narration."
                  />
                  {configError && (
                    <p className="text-xs text-red-700 dark:text-red-400" role="alert">{configError}</p>
                  )}
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={handleFounderSaveConfig}
                    disabled={isSavingConfig}
                    className="w-full"
                  >
                    {isSavingConfig ? 'Saving...' : 'Save receiving account'}
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* Confirm Button — V2: only offered when confirming performs a
              REAL action (subscription record or firm notification), and
              P0: only when a real account was displayed. */}
          {(subscriptionContext || onPaymentReport) && bankConfigured && (
            <button
              onClick={handleConfirmPayment}
              disabled={!confirmChecked}
              className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 dark:disabled:bg-zinc-700 disabled:text-slate-500 text-white font-bold rounded-lg shadow-lg transition-all transform hover:scale-[1.02] disabled:hover:scale-100"
            >
              I've Made Payment — Notify My Legal Team
            </button>
          )}

          <div className="text-center">
            <button type="button" onClick={onClose} className="text-sm text-slate-500 hover:underline">Cancel</button>
          </div>

          {/* Disclaimer — V2: no fabricated SLA, no simulated payment */}
          <p className="text-2xs text-center text-slate-400 leading-relaxed">
            {subscriptionContext
              ? 'PracticePro will verify your bank transfer and update your subscription within 24 hours.'
              : 'No payment is taken by this app — you transfer directly to your legal team’s account. Your legal team confirms receipt and updates the invoice.'}
          </p>
        </div>
      )}

      {step === 'confirming' && (
        <div className="text-center animate-fade-in">
          <div className="w-16 h-16 border-4 border-emerald-200 border-t-emerald-600 rounded-full animate-spin mx-auto mb-6"></div>
          <h3 className="text-xl font-bold text-slate-800 dark:text-zinc-100 mb-2">Notifying your legal team...</h3>
          <p className="text-slate-500">Sending your payment notification now.</p>
        </div>
      )}

      {step === 'card_redirect' && (
        <div className="text-center animate-fade-in">
          <div className="w-16 h-16 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin mx-auto mb-6"></div>
          <h3 className="text-xl font-bold text-slate-800 dark:text-zinc-100 mb-2">Redirecting to Paystack...</h3>
          <p className="text-slate-500">You'll be redirected to complete your card payment securely.</p>
        </div>
      )}

      {step === 'confirmed' && (
        <div className="text-center animate-scale-in">
          <div className="w-20 h-20 bg-emerald-100 dark:bg-emerald-900/40 rounded-full flex items-center justify-center mx-auto mb-6">
            <CheckCircleIcon className="w-12 h-12 text-emerald-600 dark:text-emerald-400" />
          </div>
          <h3 className="text-2xl font-bold text-slate-800 dark:text-zinc-100 mb-2">{subscriptionContext ? 'Payment Reported' : 'Your Legal Team Has Been Notified'}</h3>
          {transactionReference && (
            <p className="text-xs text-slate-500 mb-2">
              Reference: <span className="font-mono font-bold text-slate-700 dark:text-slate-300">{transactionReference}</span>
            </p>
          )}
          <p className="text-slate-500 mb-6">
            {subscriptionContext
              ? `We've recorded your bank transfer of ₦${formatNaira(amount)} to ${bankName}. Your reference is ${transactionReference}. Our team will verify within 24 hours. You'll get full ${subscriptionContext.requestedPlan} features once confirmed.`
              : `Your notification has been sent. ${bankName ? `Please complete the transfer of ₦${formatNaira(amount)} to ${bankName}` : 'Please complete the transfer'} if you have not already — your legal team will confirm receipt and update the invoice. This page did not take a payment.`
            }
          </p>
          <button
            onClick={handleFinish}
            className="px-8 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg shadow-lg transition-all"
          >
            Done
          </button>
        </div>
      )}
    </div>
  );
};

export default PaymentGatewayModal;
