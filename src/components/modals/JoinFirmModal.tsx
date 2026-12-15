
import React, { useState } from 'react';
import { useCoreState } from '../../contexts/CoreContext';
import { useDataActions } from '../../contexts/DataContext';
import { useAuth } from '../../contexts/AuthContext';
import { useProduct } from '../../contexts/ProductContext';
import { ShieldCheckIcon, LockClosedIcon, OfficeBuildingIcon, CheckCircleIcon, WarningIcon } from '../../constants';
import { SubscriptionPlan } from '../../types';
// ADR-0004: new buttons ride the ui/Button primitive (the raw-element count is ratcheted).
import { Button } from '../ui/Button';
// 2026-11-24 — colleague invite: an EXISTING user who clicked a colleague's
// join link (parked at /signup?invite=…, then bounced to login because the
// email already exists) gets the code prefilled here too.
import { readPendingInviteCode, takePendingInviteCode } from '../../utils/colleagueInvite';

interface JoinFirmModalProps {
  onClose: () => void;
}

const JoinFirmModal: React.FC<JoinFirmModalProps> = ({ onClose }) => {
  const { joinFirm, validateInviteCode, handleClearState } = useDataActions();
  const { coreState, isDataLoaded } = useCoreState();
  const { currentUser } = useAuth();
  const { isProperty } = useProduct();
  
  const [step, setStep] = useState<'input' | 'confirm' | 'done'>('input');
  const [inviteCode, setInviteCode] = useState(() => readPendingInviteCode() || '');
  const [foundFirmName, setFoundFirmName] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currentPlan = coreState.firmDetails.subscriptionPlan || SubscriptionPlan.Core;
  const isHighTier = currentPlan === SubscriptionPlan.Enterprise || currentPlan === SubscriptionPlan.Komplete;

  const handleValidate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = inviteCode.trim().toUpperCase();
    if (!cleanCode) return;

    setError(null);
    setIsSubmitting(true);
    
    try {
      const result = await validateInviteCode(cleanCode);
      if (result?.valid && result.firmName) {
        setFoundFirmName(result.firmName);
        setStep('confirm');
      } else {
        setError("Invalid Invite Code. Please check with your firm administrator.");
      }
    } catch (e: any) {
      setError(e.message || "Network error. Please check your connection and try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmJoin = async () => {
    if (!inviteCode) return;
    setIsSubmitting(true);

    try {
      const cleanCode = inviteCode.trim().toUpperCase();
      const newFirmId = await joinFirm(cleanCode);
      
      if (newFirmId) {
        // 2026-11-24: consume the colleague-invite parking on a successful
        // join so a later modal re-open never re-joins.
        takePendingInviteCode();
        if (!isHighTier) {
          const oldStorageKey = `practicepro_state_${currentUser?.id}`;
          localStorage.removeItem(oldStorageKey);
          handleClearState();
        }

        // JOIN-ONBOARDING (owner brief 2026-12-10): the join used to be a
        // toast + instant reload — the user never got told WHAT happens next
        // or where to learn the app. Step 'done' holds the moment: what the
        // admin sees, what the user waits for, and the Help Center nudge
        // (joined members never walk the owner's Getting Started checklist).
        // Reload still happens automatically (the 10s window also gives the
        // joinFirm notifications time to land); Continue skips the wait.
        setStep('done');
        setIsSubmitting(false);
        setTimeout(() => {
          window.location.reload();
        }, 10000);
      } else {
        setError("Join failed. Code may have expired or changed.");
        setStep('input'); // Go back to try again
        setIsSubmitting(false);
      }
    } catch (e: any) {
      console.error("Join Firm Error:", e);
      setError(e.message || "Connection failed. Please try again.");
      setStep('input');
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header — PASS 2 §5 refresh: cleaner hero (icon chip + title +
          subtitle on the surface, no boxed duplicate), consistent with the
          redesigned settings surfaces. */}
      <div className="text-center pt-1">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-50 dark:bg-primary-900/20">
          <OfficeBuildingIcon className="w-6 h-6 text-primary-600 dark:text-primary-400" />
        </div>
        <h3 className="text-lg font-bold text-slate-900 dark:text-white">{isProperty ? 'Join Another Portfolio' : 'Join Another Firm'}</h3>
        <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">
          Enter the Invite Code provided by the {isProperty ? 'manager' : 'firm administrator'}.
        </p>
      </div>

      {/* Admin Warning */}
      {currentUser?.role === 'Admin' && step === 'input' && (
        <div className="p-4 bg-amber-50 dark:bg-amber-950/40 border-l-4 border-amber-500 rounded-r-lg">
          <div className="flex items-start gap-3">
            <ShieldCheckIcon className="w-5 h-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
            <div>
              <h4 className="text-sm font-bold text-amber-800 dark:text-amber-200 uppercase tracking-wide">Privilege Transfer Warning</h4>
              <p className="text-xs text-amber-700 dark:text-amber-300 mt-1 leading-relaxed">
                You are currently an <strong>Admin</strong>. Joining another {isProperty ? 'portfolio' : 'firm'} will set your role to <strong>Pending</strong> in the new workspace. You will need the new {isProperty ? 'portfolio\'s' : 'firm\'s'} administrator to approve your access.
              </p>
            </div>
          </div>
        </div>
      )}
      
      {/* Warning Section */}
      {!isHighTier && step === 'input' && currentUser?.role !== 'Admin' && (
        <div className="p-4 bg-red-50 dark:bg-red-950/40 border-l-4 border-red-500 rounded-r-lg">
          <div className="flex items-start gap-3">
            <LockClosedIcon className="w-5 h-5 text-red-600 dark:text-red-400 flex-shrink-0 mt-0.5" />
            <div>
              <h4 className="text-sm font-bold text-red-800 uppercase tracking-wide">Data Overwrite Warning</h4>
              <p className="text-xs text-red-700 dark:text-red-400 mt-1 leading-relaxed">
                Your current plan (<strong>{currentPlan}</strong>) supports only one workspace. 
                Joining a new {isProperty ? 'portfolio' : 'firm'} will <strong>switch your active workspace</strong>. 
              </p>
            </div>
          </div>
        </div>
      )}
      
      {error && (
        <div className="p-3 bg-red-100 text-red-700 dark:text-red-400 text-xs font-bold rounded-lg border border-red-200 dark:border-red-900/50 animate-shake flex items-center gap-2">
            <span className="text-lg"><WarningIcon className="w-5 h-5 inline-block -mt-1" /></span> {error}
        </div>
      )}

      {step === 'input' ? (
        <form onSubmit={handleValidate} className="space-y-4">
          <div>
            <label htmlFor="join-invite-code" className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-zinc-400">Invite Code</label>
            <input autoComplete="off" data-lpignore="true"
              id="join-invite-code"
              type="text"
              placeholder="INV-XXXX"
              value={inviteCode}
              onChange={e => setInviteCode(e.target.value.toUpperCase())}
              className="w-full p-4 text-2xl font-mono font-bold tracking-widest text-center uppercase transition-all border border-slate-300 rounded-lg dark:border-zinc-700 bg-white dark:bg-zinc-900 focus:border-primary-500 focus:ring-2 focus:ring-primary-500/40 focus:outline-none"
              autoFocus
            />
            <p className="mt-1.5 text-center text-2xs text-slate-400 dark:text-zinc-500">
              Codes look like <span className="font-mono font-bold">INV-XXXX</span> — ask the {isProperty ? 'portfolio manager' : 'firm administrator'} if you don&apos;t have one.
            </p>
          </div>

          <div className="flex flex-col gap-2 pt-1 sm:flex-row-reverse">
            <Button
              variant="primary"
              size="md"
              fullWidth
              disabled={!inviteCode || isSubmitting}
              className="sm:flex-1"
            >
              {isSubmitting ? 'Verifying…' : 'Verify Code'}
            </Button>
            <Button
              variant="outline"
              size="md"
              fullWidth
              onClick={onClose}
              className="sm:flex-1"
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : step === 'confirm' ? (
        <div className="space-y-5 animate-fade-in">
          <div className="bg-green-50 dark:bg-green-950/40 p-4 rounded-lg border border-green-200 dark:border-green-800/50 text-center">
            <CheckCircleIcon className="w-10 h-10 text-green-500 mx-auto mb-2" />
            <h4 className="text-lg font-bold text-green-900 dark:text-green-100">{foundFirmName}</h4>
            <p className="text-xs text-green-700 dark:text-green-300 mt-1">Code Verified</p>
          </div>

          <div className="flex flex-col gap-2 pt-1 sm:flex-row-reverse">
            <Button
              variant="success"
              size="md"
              fullWidth
              disabled={isSubmitting}
              onClick={handleConfirmJoin}
              className="sm:flex-1"
            >
              {isSubmitting ? 'Joining…' : 'Yes, Join Team'}
            </Button>
            <Button
              variant="outline"
              size="md"
              fullWidth
              onClick={() => setStep('input')}
              className="sm:flex-1"
            >
              Back
            </Button>
          </div>
        </div>
      ) : (
        /* JOIN-ONBOARDING 'done' step (owner brief 2026-12-10): the join used
           to collapse into a 1.5s toast. This screen explains the approval
           ladder the user just triggered (admin gets a push + email) and
           nudges them to the Help Center — joined members never walk the
           owner's Getting Started checklist, so the Help Center IS their
           onboarding. Auto-reloads after ~10s; Continue skips the wait. */
        <div className="space-y-5 animate-fade-in">
          <div className="bg-green-50 dark:bg-green-950/40 p-4 rounded-lg border border-green-200 text-center">
            <CheckCircleIcon className="w-10 h-10 text-green-500 mx-auto mb-2" />
            <h4 className="text-lg font-bold text-green-900">Request sent to {foundFirmName}!</h4>
            <p className="text-xs text-green-700 dark:text-green-300 mt-1">
              The firm admin has been notified in the app and on their phone. If they
              don't respond within a day, they'll also get an email about your request.
            </p>
          </div>

          <div className="bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-lg p-4">
            <p className="text-xs font-bold text-slate-700 dark:text-zinc-200 uppercase tracking-wider mb-1.5">While you wait</p>
            <p className="text-sm text-slate-600 dark:text-zinc-400 leading-relaxed">
              You'll land on a status screen after this — once the admin grants access,
              the app opens straight into your workspace. There's no setup checklist for
              you (that belongs to the firm owner): the <strong>Help Center</strong> is your
              onboarding — short guides on every module — and a guided tour greets you
              on your first visit.
            </p>
          </div>

          <Button
            variant="bare"
            onClick={() => window.location.reload()}
            className="w-full py-3 bg-primary-600 text-white font-bold rounded-lg hover:bg-primary-700 transition-all shadow-lg"
          >
            Continue
          </Button>
        </div>
      )}
    </div>
  );
};

export default JoinFirmModal;
