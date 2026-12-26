/**
 * SentrySignIn — the standalone product's own authentication screen
 * ═══════════════════════════════════════════════════════════════════════
 *
 * On the DEDICATED Sentry deployment (and on the shared deployment's
 * /sentry/app surface), an unauthenticated visitor lands HERE — a
 * full-page Sentry-branded auth screen — never on the VEGA/ATRIUM
 * marketing landing or the shared auth modal.
 *
 * Reuses the real AuthContext.login / signup (the same server-verified
 * sessions, sanitised failure codes and MFA contract the workspace uses)
 * and the established Sentry auth register (authTheme SENTRY_THEME —
 * white paper card on the gatehouse-dark ground). Signup hard-pins
 * product 'sentry': verification lands in the standalone organisation +
 * facility journey (SentryOnboarding), never the workspace wizard.
 */
import React, { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { Button, Input } from '../components/ui';
import { SentryMark } from '../components/marketing/brand/ProductMarks';
import { AppMode, SubscriptionPlan } from '../types';
import { isSentryStandalone } from '../utils/sentryStandalone';

type Mode = 'signin' | 'signup' | 'verify';

const strip = (m: string) => m.replace(/^Uncaught Error: /, '');

export const SentrySignIn: React.FC = () => {
    const { login, signup, verifyEmail, resendConfirmation } = useAuth();

    const [mode, setMode] = useState<Mode>('signin');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [fullName, setFullName] = useState('');
    const [mfaCode, setMfaCode] = useState('');
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [requiresMfa, setRequiresMfa] = useState(false);

    const doSignIn = async (e: React.FormEvent) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError(null);
        try {
            const result = await login(email.trim(), password, mfaCode.trim() || undefined, true);
            if (result.success) {
                // Auth resolves reactively; SentryApp swaps to the shell
                // when currentUser arrives. Nothing else to do here.
                return;
            }
            if (result.requiresMfa) {
                setRequiresMfa(true);
                setError('Enter your two-factor code to finish signing in.');
                return;
            }
            setError(result.message || 'Sign-in failed — check your details and try again.');
        } catch (err: any) {
            setError(strip(err?.message) || 'Sign-in failed — try again.');
        } finally {
            setBusy(false);
        }
    };

    const doSignUp = async (e: React.FormEvent) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError(null);
        try {
            // product 'sentry' — the org + facility journey follows email
            // verification (SentryOnboarding), never the workspace wizard.
            const result = await signup(
                '',
                fullName.trim(),
                email.trim(),
                password,
                AppMode.Multi,
                undefined,
                SubscriptionPlan.Growth, // overridden by the sentry onboarding machinery
                'sentry',
            );
            if (result.success) {
                setMode('verify');
                setNotice('We sent a 6-digit verification code to your email. Enter it to continue.');
                return;
            }
            setError(result.message || 'Sign-up could not be started — try again.');
        } catch (err: any) {
            setError(strip(err?.message) || 'Sign-up could not be started — try again.');
        } finally {
            setBusy(false);
        }
    };

    const doVerify = async (e: React.FormEvent) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError(null);
        try {
            const result = await verifyEmail(email.trim(), code.trim(), password);
            if (result.success) return; // auth resolves; SentryApp routes to onboarding
            setError(result.message || 'Verification failed — check the code and try again.');
        } catch (err: any) {
            setError(strip(err?.message) || 'Verification failed — try again.');
        } finally {
            setBusy(false);
        }
    };

    const doResend = async () => {
        if (busy) return;
        setBusy(true);
        setError(null);
        try {
            const r = await resendConfirmation(email.trim());
            setNotice(r.success ? 'A new code is on its way.' : (r.message || 'Could not resend the code.'));
        } catch (err: any) {
            setError(strip(err?.message) || 'Could not resend the code.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="min-h-[100dvh] bg-slate-950 flex items-center justify-center px-4 py-8" data-testid="sentry-signin">
            <div className="w-full max-w-md">
                {/* Brand block — the product's own mark, no company hub chrome */}
                <div className="flex flex-col items-center text-center mb-6">
                    <SentryMark className="h-14 w-14" title="Sentry — a PracticePro product" />
                    <p className="mt-3 text-2xs uppercase tracking-[0.2em] font-bold text-slate-400">Sentry</p>
                    <p className="text-xs text-slate-500 mt-1">Visitor management and security operations</p>
                </div>

                <div className="bg-white rounded-2xl shadow-2xl border border-slate-900/15 overflow-hidden" data-testid="sentry-signin-card">
                    <div className="h-1 bg-slate-900" aria-hidden="true" />
                    <div className="p-6 sm:p-8">
                        {mode === 'verify' ? (
                            <form onSubmit={doVerify} className="space-y-4">
                                <h1 className="text-base font-bold text-slate-900">Verify your email</h1>
                                {notice && <p className="text-xs text-slate-500 leading-relaxed">{notice}</p>}
                                <Input
                                    label="Verification code"
                                    value={code}
                                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCode(e.target.value)}
                                    inputMode="numeric"
                                    maxLength={6}
                                    placeholder="6-digit code"
                                    required
                                />
                                <Button type="submit" variant="primary" className="w-full !bg-slate-900 hover:!bg-slate-800" disabled={busy} loading={busy}>
                                    Verify and continue
                                </Button>
                                <button type="button" onClick={doResend} className="block w-full text-center text-2xs font-bold text-slate-500 hover:text-slate-700 underline">
                                    Resend the code
                                </button>
                                {error && <p role="alert" className="text-xs font-semibold text-rose-700">{error}</p>}
                            </form>
                        ) : mode === 'signup' ? (
                            <form onSubmit={doSignUp} className="space-y-4" data-testid="sentry-signup-form">
                                <h1 className="text-base font-bold text-slate-900">Create your Sentry organisation</h1>
                                <p className="text-xs text-slate-500 leading-relaxed">
                                    One account for your security operations. The 30-day Sentry trial
                                    starts when you create your organisation — no card required.
                                </p>
                                <Input label="Your full name" value={fullName} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFullName(e.target.value)} autoComplete="name" required maxLength={120} />
                                <Input label="Work email" type="email" value={email} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEmail(e.target.value)} autoComplete="email" required />
                                <Input label="Password" type="password" value={password} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPassword(e.target.value)} autoComplete="new-password" required minLength={8} />
                                <Button type="submit" variant="primary" className="w-full !bg-slate-900 hover:!bg-slate-800" disabled={busy} loading={busy} data-testid="sentry-signup-submit">
                                    Create account
                                </Button>
                                {error && <p role="alert" className="text-xs font-semibold text-rose-700">{error}</p>}
                                <p className="text-center text-2xs text-slate-500">
                                    Already have an account?{' '}
                                    <button type="button" onClick={() => { setMode('signin'); setError(null); }} className="font-bold text-slate-700 underline">
                                        Sign in
                                    </button>
                                </p>
                            </form>
                        ) : (
                            <form onSubmit={doSignIn} className="space-y-4" data-testid="sentry-login-form">
                                <h1 className="text-base font-bold text-slate-900">Sign in to Sentry</h1>
                                <Input label="Email" type="email" value={email} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEmail(e.target.value)} autoComplete="email" required />
                                <Input label="Password" type="password" value={password} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPassword(e.target.value)} autoComplete="current-password" required />
                                {requiresMfa && (
                                    <Input label="Two-factor code" value={mfaCode} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMfaCode(e.target.value)} inputMode="numeric" maxLength={8} placeholder="6-digit code" />
                                )}
                                <Button type="submit" variant="primary" className="w-full !bg-slate-900 hover:!bg-slate-800" disabled={busy} loading={busy} data-testid="sentry-login-submit">
                                    Sign in
                                </Button>
                                {error && <p role="alert" className="text-xs font-semibold text-rose-700">{error}</p>}
                                <p className="text-center text-2xs text-slate-500">
                                    New to Sentry?{' '}
                                    <button type="button" onClick={() => { setMode('signup'); setError(null); }} className="font-bold text-slate-700 underline" data-testid="sentry-signin-to-signup">
                                        Create an organisation
                                    </button>
                                </p>
                            </form>
                        )}
                    </div>
                </div>

                <div className="mt-6 flex flex-col items-center gap-1.5">
                    {/* The marketing entry only exists on the SHARED deployment —
                        the dedicated product build hides it (its /visitormanagement
                        is the workspace bundle this product deliberately does not ship). */}
                    {!isSentryStandalone() && (
                        <a href="/visitormanagement" className="text-2xs text-slate-500 hover:text-slate-300 underline">
                            Product overview
                        </a>
                    )}
                    <p className="text-2xs text-slate-600">Sentry — a PracticePro product.</p>
                </div>
            </div>
        </div>
    );
};

export default SentrySignIn;
