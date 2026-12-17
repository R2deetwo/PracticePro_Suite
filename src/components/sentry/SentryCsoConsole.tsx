/**
 * SentryCsoConsole — the CSO Security View (CSO brief, Chunk 2.2)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * The estate's Chief Security Officer, authenticated via their registered
 * email/phone + OTP, sees:
 *   • the currently active gatehouse login (identity + shift label), the
 *     shift password (revealable — it rides the credentials email inside
 *     the identity's own Woosh inbox; nothing is stored reversible), and
 *     the active Shift Quick-Login Link;
 *   • "Rotate Credentials Now" — if a guard leaves or a device is
 *     compromised: the old login, every active session and every previous
 *     quick-login link die INSTANTLY while a fresh set is minted and
 *     dispatched (email + WhatsApp heads-up to the CSO);
 *   • "Send to Guards (WhatsApp / Email)" — share the current shift
 *     credentials or a one-tap quick-login link with the guards;
 *   • the rotation schedule + next automatic rotation.
 */
import React, { useMemo, useState } from 'react';
import { useAction, useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { Button, Input } from '../ui';
import {
    ClipboardIcon,
    EyeIcon,
    KeyIcon,
    MailIcon,
    PhoneIcon,
    RefreshIcon,
    ShieldCheckIcon,
} from '../../constants';
import { whatsappShareUrl } from '../../utils/whatsappShare';

const fmtDT = (ms?: number | null) =>
    ms ? new Date(ms).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : '—';

const SCHEDULE_LABELS: Record<string, string> = {
    manual: 'Manual only',
    '12h': 'Every 12 hours',
    '24h': 'Every 24 hours',
    weekly: 'Weekly',
};

export const SentryCsoConsole: React.FC<{
    portalToken: string;
    propertyId: string;
    estateName: string | null;
}> = ({ portalToken, propertyId, estateName }) => {
    const context = useQuery(api.sentryPortal.getSentryPortalContext, { portalToken });
    const rotate = useAction(api.sentryPortal.rotateSentryShift);
    const regenerateLink = useMutation(api.sentryPortal.regenerateQuickLoginLink);
    const revealPassword = useAction(api.sentryPortal.revealShiftPassword);
    const sendToEmail = useAction(api.sentryPortal.sendShiftCredentialsToEmail);

    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [quickLink, setQuickLink] = useState<string | null>(null);
    const [quickLinkExpires, setQuickLinkExpires] = useState<number | null>(null);
    const [revealed, setRevealed] = useState<string | null>(null);
    const [copied, setCopied] = useState<string | null>(null);
    const [guardEmail, setGuardEmail] = useState('');

    const shift = context?.shift ?? null;
    const rotation = context?.rotation ?? null;

    const copy = (text: string, tag: string) => {
        try {
            void navigator.clipboard.writeText(text);
            setCopied(tag);
            setTimeout(() => setCopied(null), 1600);
        } catch { /* clipboard unavailable on some webviews */ }
    };

    const doRotate = async () => {
        setError(null);
        setNotice(null);
        if (!window.confirm(
            'Rotate credentials now? The current gatehouse login, every active session and every previous quick-login link die IMMEDIATELY. A fresh set will be emailed to you.',
        )) return;
        setBusy('rotate');
        try {
            const r: any = await rotate({ propertyId, portalToken, origin: window.location.origin });
            setQuickLink(r?.quickLoginLink ?? null);
            setQuickLinkExpires(r?.quickLoginExpiresAt ?? null);
            setRevealed(r?.password ?? null);
            setNotice(
                `Rotated to Shift #${r?.shiftNumber ?? '—'} · ${r?.email ?? ''}. ` +
                `Password shown once below — it was also emailed to you. ` +
                `${r?.revokedSessions ?? 0} active session(s) revoked instantly.`,
            );
        } catch (err: any) {
            setError(err?.message || 'Rotation failed — try again.');
        } finally {
            setBusy(null);
        }
    };

    const doRegenerateLink = async () => {
        setError(null);
        setBusy('link');
        try {
            const r: any = await regenerateLink({ propertyId, portalToken, origin: window.location.origin });
            setQuickLink(r?.quickLoginLink ?? null);
            setQuickLinkExpires(r?.expiresAt ?? null);
            setNotice(`Fresh quick-login link minted — the previous one died instantly. Valid until ${fmtDT(r?.expiresAt)}.`);
        } catch (err: any) {
            setError(err?.message || 'Could not mint a link.');
        } finally {
            setBusy(null);
        }
    };

    const doReveal = async () => {
        setError(null);
        if (revealed) { setRevealed(null); return; }
        setBusy('reveal');
        try {
            const r: any = await revealPassword({ propertyId, portalToken });
            if (r?.available) setRevealed(r.password);
            else {
                setError(
                    r?.reason === 'credentials_email_expired'
                        ? 'The credentials email has aged out of the gatehouse inbox — rotate now for a fresh set (it is emailed to you).'
                        : 'The password cannot be read right now — rotate for a fresh set; it is emailed to you on every rotation.',
                );
            }
        } catch (err: any) {
            setError(err?.message || 'Could not read the password.');
        } finally {
            setBusy(null);
        }
    };

    const doWhatsAppShare = async () => {
        setError(null);
        setBusy('wa');
        try {
            // Fresh link on every share — the previous one dies instantly.
            const r: any = await regenerateLink({ propertyId, portalToken, origin: window.location.origin });
            const link = r?.quickLoginLink ?? '';
            const text = [
                `SENTRYPASS — CURRENT SHIFT SIGN-IN`,
                `Estate: ${estateName || 'the estate'}`,
                `Shift: ${shift?.label ?? '—'}`,
                `Sign-in email: ${shift?.email ?? '—'}`,
                `One-tap link (valid until ${fmtDT(r?.expiresAt)}):`,
                link,
                `Use the shift email + password from the credentials email to sign in at ${window.location.origin}/sentry.`,
            ].join('\n');
            window.open(whatsappShareUrl(null, text), '_blank', 'noopener,noreferrer');
            setNotice('WhatsApp opened with the current shift sign-in (a fresh one-tap link was minted).');
        } catch (err: any) {
            setError(err?.message || 'Could not prepare the share.');
        } finally {
            setBusy(null);
        }
    };

    const doSendEmail = async () => {
        setError(null);
        setNotice(null);
        setBusy('email');
        try {
            const r: any = await sendToEmail({
                propertyId,
                portalToken,
                toEmail: guardEmail.trim(),
                origin: window.location.origin,
            });
            setNotice(
                r?.success
                    ? `Sent to ${guardEmail.trim()}${r?.carriedPassword ? ' (with the current password)' : ' (one-tap link; password omitted — ask the guard to use the link)'}.`
                    : 'The email could not be sent — try again.',
            );
            setGuardEmail('');
        } catch (err: any) {
            setError(err?.message || 'Could not send.');
        } finally {
            setBusy(null);
        }
    };

    const scheduleLabel = useMemo(
        () => SCHEDULE_LABELS[rotation?.schedule ?? 'manual'] ?? 'Manual only',
        [rotation?.schedule],
    );

    if (context && context.kind !== 'cso') return null;

    return (
        <section className="rounded-2xl bg-slate-900/80 border border-slate-800 p-5" aria-label="CSO Security View">
            <div className="flex items-center gap-2.5 mb-4">
                <ShieldCheckIcon className="w-5 h-5 text-emerald-400" aria-hidden="true" />
                <h2 className="text-lg font-bold text-white">CSO Security View</h2>
                <span className="ml-auto text-3xs text-slate-500 truncate max-w-[180px]">
                    {rotation?.schedule ? `Rotation: ${scheduleLabel}` : ''}
                </span>
            </div>

            {error && (
                <div className="mb-4 rounded-lg bg-rose-500/10 border border-rose-500/20 px-3 py-2.5 text-sm text-rose-300" role="alert">
                    {error}
                </div>
            )}
            {notice && !error && (
                <div className="mb-4 rounded-lg bg-emerald-500/10 border border-emerald-500/20 px-3 py-2.5 text-sm text-emerald-300" role="status">
                    {notice}
                </div>
            )}

            {!shift ? (
                <div className="rounded-2xl border border-slate-800 bg-slate-800/40 p-4">
                    <p className="text-sm text-slate-300 mb-3">
                        No active shift credentials for this estate. Rotate once to provision the first set
                        (identity + password + quick-login link) — it is emailed to you instantly.
                    </p>
                    <Button variant="success" loading={busy === 'rotate'} disabled={busy !== null} onClick={doRotate}>
                        <KeyIcon className="w-4 h-4" aria-hidden="true" />
                        Provision first shift
                    </Button>
                </div>
            ) : (
                <>
                    {/* Active credentials */}
                    <div className="rounded-2xl border border-slate-800 bg-slate-800/40 p-4 mb-4">
                        <p className="text-3xs uppercase tracking-widest text-slate-500 mb-2">Active gatehouse login</p>
                        <dl className="text-sm">
                            <div className="flex items-start justify-between gap-3 py-1">
                                <dt className="text-slate-400">Shift</dt>
                                <dd className="text-slate-100 font-semibold text-right">{shift.label || '—'}</dd>
                            </div>
                            <div className="flex items-start justify-between gap-3 py-1">
                                <dt className="text-slate-400">Sign-in email</dt>
                                <dd className="text-slate-100 text-right break-all">{shift.email || '—'}</dd>
                            </div>
                            <div className="flex items-start justify-between gap-3 py-1">
                                <dt className="text-slate-400">Shift password</dt>
                                <dd className="text-right">
                                    {revealed ? (
                                        <span className="font-mono text-emerald-300" data-testid="revealed-password">{revealed}</span>
                                    ) : (
                                        <span className="font-mono text-slate-600">••••••••••••</span>
                                    )}
                                    {' '}
                                    <Button variant="ghost" size="sm" loading={busy === 'reveal'} disabled={busy !== null} onClick={doReveal} aria-label={revealed ? 'Hide password' : 'Reveal password'}>
                                        <EyeIcon className="w-4 h-4" aria-hidden="true" />
                                        {revealed ? 'Hide' : 'Reveal'}
                                    </Button>
                                </dd>
                            </div>
                            <div className="flex items-start justify-between gap-3 py-1">
                                <dt className="text-slate-400">Issued</dt>
                                <dd className="text-slate-300 text-right">{fmtDT(shift.issuedAt)}</dd>
                            </div>
                        </dl>
                        <p className="text-3xs text-slate-500 leading-relaxed mt-3 pt-3 border-t border-slate-800">
                            The password rides the credentials email inside the gatehouse identity's own
                            inbox — nothing is stored reversible. Rotating always re-issues a fresh set.
                        </p>
                    </div>

                    {/* Quick-login link */}
                    <div className="rounded-2xl border border-slate-800 bg-slate-800/40 p-4 mb-4">
                        <div className="flex items-center gap-2 mb-2">
                            <PhoneIcon className="w-4 h-4 text-slate-400" aria-hidden="true" />
                            <p className="text-3xs uppercase tracking-widest text-slate-500">
                                Shift Quick-Login Link
                            </p>
                        </div>
                        {quickLink ? (
                            <>
                                <p className="text-xs font-mono text-emerald-300 break-all mb-1" data-testid="quick-login-link">
                                    {quickLink}
                                </p>
                                <p className="text-3xs text-slate-500 mb-2">
                                    Valid until {fmtDT(quickLinkExpires)} — dies instantly at the next rotation.
                                </p>
                            </>
                        ) : (
                            <p className="text-xs text-slate-500 mb-2">
                                Mint a fresh one-tap link for the guards — the previous link dies the moment
                                it is replaced.
                            </p>
                        )}
                        <div className="flex flex-wrap gap-2">
                            {quickLink && (
                                <Button variant="outline" size="sm" onClick={() => copy(quickLink, 'link')}>
                                    <ClipboardIcon className="w-4 h-4" aria-hidden="true" />
                                    {copied === 'link' ? 'Copied' : 'Copy link'}
                                </Button>
                            )}
                            <Button variant="outline" size="sm" loading={busy === 'link'} disabled={busy !== null} onClick={doRegenerateLink}>
                                <RefreshIcon className="w-4 h-4" aria-hidden="true" />
                                {quickLink ? 'Mint fresh link' : 'Mint link'}
                            </Button>
                        </div>
                    </div>

                    {/* Rotate + dispatch */}
                    <div className="grid sm:grid-cols-2 gap-3 mb-4">
                        <Button variant="success" size="lg" loading={busy === 'rotate'} disabled={busy !== null} onClick={doRotate}>
                            <RefreshIcon className="w-5 h-5" aria-hidden="true" />
                            Rotate Credentials Now
                        </Button>
                        <Button variant="outline" size="lg" loading={busy === 'wa'} disabled={busy !== null} onClick={doWhatsAppShare}>
                            <PhoneIcon className="w-5 h-5" aria-hidden="true" />
                            Send to Guards (WhatsApp)
                        </Button>
                    </div>

                    <form
                        className="flex flex-col sm:flex-row gap-3 mb-4"
                        onSubmit={(e) => { e.preventDefault(); if (guardEmail.trim()) doSendEmail(); }}
                    >
                        <div className="flex-1">
                            <Input
                                label="Send to Guards (Email)"
                                type="email"
                                value={guardEmail}
                                onChange={(e) => setGuardEmail(e.target.value)}
                                placeholder="guard@estate.example"
                                required
                            />
                        </div>
                        <div className="sm:pt-6">
                            <Button type="submit" variant="outline" loading={busy === 'email'} disabled={busy !== null}>
                                <MailIcon className="w-4 h-4 mr-1.5" aria-hidden="true" />
                                Email credentials
                            </Button>
                        </div>
                    </form>

                    {/* Schedule line */}
                    <p className="text-3xs text-slate-500 leading-relaxed">
                        Rotation schedule: <span className="text-slate-300">{scheduleLabel}</span>
                        {rotation?.nextRotationAt
                            ? ` — next automatic rotation ${fmtDT(rotation.nextRotationAt)}.`
                            : ' — rotate manually whenever a guard leaves or a device is compromised.'}
                        {' '}The schedule is set by the Property Manager in Atrium → Settings → Security &amp; Access.
                    </p>
                </>
            )}
        </section>
    );
};
