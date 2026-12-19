/**
 * SentryOnboarding — the STANDALONE Sentry organisation + facility journey
 * (Sentry standalone productisation Phase 1; S-ARCH-1 + brief §14-PH1).
 * ═══════════════════════════════════════════════════════════════════════
 *
 * A user who signed up with product 'sentry' never sees the Vega/Atrium
 * workspace wizard. After email verification they land HERE (App.tsx routes
 * firm-less sentry-product users to this journey) and complete exactly two
 * steps, in Sentry branding, without an Atrium workspace or Atrium surfaces:
 *
 *   Step 1 — ORGANISATION: createFirm (product 'sentry', Core plan with the
 *            30-day trial machinery). The backend grants the VMS capability
 *            + 30-day trial blob at creation (S-DEC-4) — no founder
 *            round-trip, no paywall copy.
 *   Step 2 — FACILITY: createSentryEstate (the real mutation the in-workspace
 *            SentryCsoPanel first-estate card uses) — one estate, no rent or
 *            money fields.
 *
 * Completion hands back to App.tsx, which navigates to /sentry/admin — the
 * standalone admin surface. The generic OnboardingWizard (its plan picker,
 * practice profile, channels, team steps) is deliberately NOT part of this
 * journey: standalone estate-security onboarding is organisation + facility,
 * and everything else is configurable from the admin surface afterwards.
 *
 * Reuses the shared data layer (useDataActions.createFirm) — no parallel
 * mutation wiring, the same 30-second timeout + error affordances. The
 * wizard-in-progress sessionStorage flag is shared with the workspace wizard
 * so App's mount guard keeps THIS journey mounted across the refreshUser
 * race exactly as it does for the generic wizard.
 */
import React, { useState } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { useAuth } from '../../contexts/AuthContext';
import { useDataActions } from '../../contexts/DataContext';
import { useUI } from '../../contexts/UIContext';
import { SubscriptionPlan } from '../../types';
import { Button, Input } from '../ui';
import { SentryMark } from '../marketing/brand/ProductMarks';
import {
    CheckCircleIcon,
    ShieldCheckIcon,
    OfficeBuildingIcon,
} from '../../constants';

const SENTRY_ONBOARDING_FLAG = 'practicepro_wizard_in_progress_ts';

export interface SentryOnboardingProps {
    /** Fired when organisation + facility are complete (App navigates to /sentry/admin). */
    onComplete: () => void;
}

export const SentryOnboarding: React.FC<SentryOnboardingProps> = ({ onComplete }) => {
    const { currentUser } = useAuth();
    const { createFirm } = useDataActions();
    const { addToast } = useUI();

    // ── Step state ────────────────────────────────────────────────────────
    // 'org' → 'facility' → onComplete. createdFirmId survives the refreshUser
    // race the same way the workspace wizard's does (the App mount condition
    // reads the SAME wizard-in-progress flag, set below before createFirm).
    const [step, setStep] = useState<'org' | 'facility'>('org');
    const [orgName, setOrgName] = useState('');
    const [estateName, setEstateName] = useState('');
    const [estateAddress, setEstateAddress] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const setWizardFlag = () => {
        try { sessionStorage.setItem(SENTRY_ONBOARDING_FLAG, String(Date.now())); } catch { /* noop */ }
    };
    const clearWizardFlag = () => {
        try {
            sessionStorage.removeItem('practicepro_wizard_in_progress');
            sessionStorage.removeItem(SENTRY_ONBOARDING_FLAG);
        } catch { /* noop */ }
    };

    // ── Step 1: create the organisation ───────────────────────────────────
    const handleCreateOrg = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!orgName.trim() || busy) return;
        setBusy(true);
        setError(null);
        setWizardFlag();
        try {
            // Product 'sentry' flows end-to-end: users.product was set at
            // signup; the firm row stores product 'sentry' with the VMS
            // capability + 30-day trial blob (backend, createFirm). Core is
            // the billing base; the trial machinery grants the plan depth.
            const firmId = await createFirm(orgName.trim(), 'Address Pending', SubscriptionPlan.Core, {
                email: currentUser?.email || '',
                name: currentUser?.name || '',
            }, 'sentry', false, true);
            if (!firmId) throw new Error('The organisation could not be created. Check your connection and try again.');
            setStep('facility');
        } catch (err: any) {
            setError(err?.message || 'Could not create the organisation. Please try again.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="h-[100dvh] w-full overflow-y-auto bg-slate-950 flex items-start sm:items-center justify-center px-4 py-10">
            <div className="w-full max-w-lg">
                <div className="flex flex-col items-center text-center mb-8">
                    <SentryMark className="h-12 w-12 mb-4" title="Sentry — a PracticePro product" />
                    <h1 className="text-2xl font-bold text-white tracking-tight">
                        {step === 'org' ? 'Set up your Sentry organisation' : 'Add your first facility'}
                    </h1>
                    <p className="text-sm text-slate-400 mt-2 max-w-[42ch]">
                        {step === 'org'
                            ? 'One organisation for all your estates and security operations. You can rename it later.'
                            : 'The gated estate or premises this organisation secures. You can add more facilities any time.'}
                    </p>
                </div>

                <div className="bg-white rounded-2xl shadow-2xl p-6 sm:p-8">
                    {error && (
                        <div className="mb-4 px-3 py-2.5 bg-rose-50 border border-rose-200 rounded-md">
                            <p className="text-xs font-semibold text-rose-700">{error}</p>
                        </div>
                    )}

                    {step === 'org' && (
                        <form onSubmit={handleCreateOrg} className="space-y-4">
                            <div>
                                <label htmlFor="sentry-org-name" className="block text-sm font-semibold text-slate-700 mb-1.5">Organisation name</label>
                                <Input
                                    id="sentry-org-name"
                                    type="text"
                                    value={orgName}
                                    onChange={(e) => setOrgName(e.target.value)}
                                    placeholder="e.g. Blue Harbour Estates Ltd"
                                    autoFocus
                                    required
                                />
                            </div>
                            <p className="text-2xs text-slate-500 flex items-start gap-1.5">
                                <ShieldCheckIcon className="w-3.5 h-3.5 mt-0.5 shrink-0 text-slate-400" />
                                Your 30-day Sentry trial starts when the organisation is created — every feature, no card required.
                            </p>
                            <Button
                                type="submit"
                                disabled={busy || !orgName.trim()}
                                className="w-full bg-slate-900 hover:bg-slate-800 text-white"
                            >
                                {busy ? 'Creating organisation…' : 'Create organisation'}
                            </Button>
                        </form>
                    )}

                    {step === 'facility' && (
                        <EstateStep
                            estateName={estateName}
                            setEstateName={setEstateName}
                            estateAddress={estateAddress}
                            setEstateAddress={setEstateAddress}
                            busy={busy}
                            setBusy={setBusy}
                            error={error}
                            setError={setError}
                            orgName={orgName}
                            onDone={() => {
                                clearWizardFlag();
                                addToast('Your Sentry organisation is ready.', { type: 'success' });
                                onComplete();
                            }}
                        />
                    )}
                </div>

                <p className="text-center text-2xs text-slate-500 mt-6">
                    Sentry — visitor management and access control. A PracticePro product.
                </p>
            </div>
        </div>
    );
};

/**
 * EstateStep — the facility form. A separate component so it can hold the
 * convex mutation hook (createSentryEstate is not part of the shared
 * DataContext surface). The mutation is gated by the SAME entitlement the
 * signup trial satisfies.
 */
const EstateStep: React.FC<{
    estateName: string;
    setEstateName: (v: string) => void;
    estateAddress: string;
    setEstateAddress: (v: string) => void;
    busy: boolean;
    setBusy: (v: boolean) => void;
    error: string | null;
    setError: (v: string | null) => void;
    orgName: string;
    onDone: () => void;
}> = ({ estateName, setEstateName, estateAddress, setEstateAddress, busy, setBusy, error, setError, orgName, onDone }) => {
    const { bearerToken, currentUser } = useAuth();
    const createEstate = useMutation(api.sentryOnboarding.createSentryEstate);

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!estateName.trim() || busy || !currentUser?.firmId) return;
        setBusy(true);
        setError(null);
        try {
            await createEstate({
                firmId: currentUser.firmId,
                estateName: estateName.trim(),
                address: estateAddress.trim() || undefined,
                userEmail: currentUser.email || undefined,
                sessionToken: bearerToken ?? undefined,
            });
            onDone();
        } catch (err: any) {
            // The entitlement gate can still speak first (e.g. an expired
            // trial on a re-entry) — surface its exact message.
            setError(err?.message?.replace('Uncaught Error: ', '') || 'Could not create the facility. Please try again.');
            setBusy(false);
        }
    };

    return (
        <form onSubmit={submit} className="space-y-4">
            <div className="flex items-center gap-2 px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-md">
                <OfficeBuildingIcon className="w-4 h-4 text-slate-500 shrink-0" />
                <p className="text-xs text-slate-600"><strong>{orgName}</strong> created — your 30-day trial is running.</p>
                <CheckCircleIcon className="w-4 h-4 text-emerald-600 shrink-0 ml-auto" />
            </div>
            <div>
                <label htmlFor="sentry-estate-name" className="block text-sm font-semibold text-slate-700 mb-1.5">Facility name</label>
                <Input
                    id="sentry-estate-name"
                    type="text"
                    value={estateName}
                    onChange={(e) => setEstateName(e.target.value)}
                    placeholder="e.g. Blue Harbour Estate, Phase 1"
                    autoFocus
                    required
                />
            </div>
            <div>
                <label htmlFor="sentry-estate-address" className="block text-sm font-semibold text-slate-700 mb-1.5">
                    Address <span className="text-slate-400 font-normal">(optional)</span>
                </label>
                <Input
                    id="sentry-estate-address"
                    type="text"
                    value={estateAddress}
                    onChange={(e) => setEstateAddress(e.target.value)}
                    placeholder="e.g. 12 Harbour Road, Lekki, Lagos"
                />
            </div>
            {error && (
                <div className="px-3 py-2.5 bg-rose-50 border border-rose-200 rounded-md">
                    <p className="text-xs font-semibold text-rose-700">{error}</p>
                </div>
            )}
            <Button
                type="submit"
                disabled={busy || !estateName.trim()}
                className="w-full bg-slate-900 hover:bg-slate-800 text-white"
            >
                {busy ? 'Creating facility…' : 'Create facility & finish setup'}
            </Button>
        </form>
    );
};

export default SentryOnboarding;
