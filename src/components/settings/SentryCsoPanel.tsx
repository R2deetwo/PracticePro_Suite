/**
 * SentryCsoPanel — estate CSO + rotating gatehouse credentials (CSO brief)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Atrium Settings → Security & Access (SentryPass). Per estate, the
 * Property Manager / Admin can:
 *   • assign the Chief Security Officer (Name, Email, Phone/WhatsApp);
 *   • configure the Credential Rotation Schedule (Manual only / 12h /
 *     24h / Weekly — the hourly sweep rotates due estates and re-arms);
 *   • one-click "Cycle Credentials Now" — the old gatehouse login, all
 *     its sessions and every Shift Quick-Login Link die INSTANTLY, a
 *     fresh set is minted via the Woosh API
 *     (gatehouse.<estate-slug>.<random>@woosh.dpdns.org + high-entropy
 *     password + quick-login link) and dispatched to the CSO.
 *
 * The revealed set is shown ONCE (copy it now) — the password is stored
 * only as a PBKDF2 hash; it also rides the credentials email.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useAction, useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { Button, Input, Select } from '../ui';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { useGatehouseProperties } from '../../hooks/useGatehouseProperties';
import {
    ClipboardIcon,
    KeyIcon,
    MailIcon,
    RefreshIcon,
    ShieldCheckIcon,
    PhoneIcon,
} from '../../constants';
import { whatsappShareUrl } from '../../utils/whatsappShare';

const fmtDT = (ms?: number | null) =>
    ms ? new Date(ms).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : '—';

const SCHEDULE_OPTIONS = [
    { value: 'manual', label: 'Manual only — I rotate myself' },
    { value: '12h', label: 'Every 12 hours' },
    { value: '24h', label: 'Every 24 hours' },
    { value: 'weekly', label: 'Weekly' },
];

interface RevealedCredentials {
    shiftNumber: number;
    email: string;
    password: string;
    quickLoginLink: string;
    quickLoginExpiresAt: number;
    revokedSessions: number;
    nextRotationAt: number | null;
}

export const SentryCsoPanel: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const { addToast } = useUI();
    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    const properties = useGatehouseProperties(firmId);
    const [propertyId, setPropertyId] = useState('');
    const rows = useQuery(
        api.sentryPortal.getSentryEstateSettingsAdmin,
        firmId ? { firmId, userEmail, sessionToken } : 'skip',
    );
    const save = useMutation(api.sentryPortal.saveSentryEstateSettings);
    const rotate = useAction(api.sentryPortal.rotateSentryShift);

    const [csoName, setCsoName] = useState('');
    const [csoEmail, setCsoEmail] = useState('');
    const [csoPhone, setCsoPhone] = useState('');
    const [schedule, setSchedule] = useState('manual');
    const [busy, setBusy] = useState<string | null>(null);
    const [revealed, setRevealed] = useState<RevealedCredentials | null>(null);
    const [copied, setCopied] = useState<string | null>(null);

    const row = useMemo(
        () => (rows ?? []).find((r: any) => String(r.propertyId) === String(propertyId)) ?? null,
        [rows, propertyId],
    );

    // Prefill the form whenever the SELECTED estate changes. A ref (not
    // deps) reads the current row so a query refresh never resets the
    // form while the admin is typing.
    const rowRef = React.useRef<any>(row);
    rowRef.current = row;
    useEffect(() => {
        const current: any = rowRef.current;
        if (!current) return;
        setCsoName(current.csoName ?? '');
        setCsoEmail(current.csoEmail ?? '');
        setCsoPhone(current.csoPhone ?? '');
        setSchedule(current.rotationSchedule ?? 'manual');
        setRevealed(null);
    }, [propertyId]);

    const copy = (text: string, tag: string) => {
        try {
            void navigator.clipboard.writeText(text);
            setCopied(tag);
            setTimeout(() => setCopied(null), 1600);
        } catch { /* webview without clipboard */ }
    };

    const doSave = async () => {
        if (!propertyId) return;
        setBusy('save');
        try {
            await save({
                firmId,
                propertyId,
                csoName: csoName.trim() || undefined,
                csoEmail: csoEmail.trim() || undefined,
                csoPhone: csoPhone.trim() || undefined,
                rotationSchedule: schedule,
                userEmail,
                sessionToken,
            });
            addToast('CSO + rotation schedule updated for this estate.', { type: 'success' });
        } catch (err: any) {
            addToast(err?.message || 'Could not save — try again.', { type: 'error' });
        } finally {
            setBusy(null);
        }
    };

    const doRotate = async () => {
        if (!propertyId) return;
        if (!window.confirm(
            'Cycle credentials now? The current gatehouse login, every active session and every quick-login link die IMMEDIATELY. A fresh set is minted and dispatched to the CSO.',
        )) return;
        setBusy('rotate');
        try {
            const r: any = await rotate({
                propertyId,
                origin: window.location.origin,
                userEmail,
                sessionToken,
            });
            setRevealed({
                shiftNumber: r?.shiftNumber ?? 0,
                email: r?.email ?? '',
                password: r?.password ?? '',
                quickLoginLink: r?.quickLoginLink ?? '',
                quickLoginExpiresAt: r?.quickLoginExpiresAt ?? 0,
                revokedSessions: r?.revokedSessions ?? 0,
                nextRotationAt: r?.nextRotationAt ?? null,
            });
            addToast(
                `Rotated — Shift #${r?.shiftNumber ?? '—'}. Copy the new set now — it is shown once. The CSO was notified.`,
                { type: 'success', duration: 8000 },
            );
        } catch (err: any) {
            addToast(err?.message || 'Rotation failed — try again.', { type: 'error' });
        } finally {
            setBusy(null);
        }
    };

    const shareWhatsApp = () => {
        if (!revealed) return;
        const text = [
            `SENTRYPASS — ROTATED GATEHOUSE CREDENTIALS (Shift #${revealed.shiftNumber})`,
            `Sign-in email: ${revealed.email}`,
            `Shift password: ${revealed.password}`,
            `One-tap link (valid until ${fmtDT(revealed.quickLoginExpiresAt)}):`,
            revealed.quickLoginLink,
            `Sign in at ${window.location.origin}/sentry.`,
        ].join('\n');
        window.open(whatsappShareUrl(null, text), '_blank', 'noopener,noreferrer');
    };

    const estateOptions = useMemo(
        () => (properties ?? []).map((p) => ({ value: String(p.id), label: p.name || 'Estate' })),
        [properties],
    );

    return (
        <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6">
            <div className="flex items-center gap-2.5 mb-1">
                <ShieldCheckIcon className="w-5 h-5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    SentryPass Portal — CSO &amp; Rotating Gatehouse Credentials
                </h2>
            </div>
            <p className="text-sm text-slate-500 dark:text-zinc-400 leading-relaxed mb-5">
                Assign each estate's Chief Security Officer, choose how often gatehouse credentials
                rotate, and cycle them instantly. Guards sign in at the{' '}
                <a href="/sentry" target="_blank" rel="noopener noreferrer" className="font-semibold text-primary-600 dark:text-primary-400 hover:underline">
                    SentryPass Portal
                </a>{' '}
                with the rotating identity{' '}
                <span className="font-mono text-xs">gatehouse.&lt;estate&gt;.&lt;random&gt;@woosh.dpdns.org</span>{' '}
                + password, or a one-tap Shift Quick-Login Link.
            </p>

            <div className="grid gap-4 md:grid-cols-2">
                <Select
                    label="Estate"
                    options={[{ value: '', label: properties === null ? 'Loading…' : 'Choose an estate' }, ...estateOptions]}
                    value={propertyId}
                    onChange={(e) => setPropertyId(e.target.value)}
                />
                <Select
                    label="Credential rotation schedule"
                    options={SCHEDULE_OPTIONS}
                    value={schedule}
                    onChange={(e) => setSchedule(e.target.value)}
                />
                <Input
                    label="CSO name"
                    value={csoName}
                    onChange={(e) => setCsoName(e.target.value)}
                    placeholder="e.g. Adewale Johnson"
                />
                <Input
                    label="CSO email (OTP + rotation notices)"
                    type="email"
                    value={csoEmail}
                    onChange={(e) => setCsoEmail(e.target.value)}
                    placeholder="cso@estate.example"
                />
                <Input
                    label="CSO phone / WhatsApp"
                    type="tel"
                    value={csoPhone}
                    onChange={(e) => setCsoPhone(e.target.value)}
                    placeholder="0801… — rotation heads-up lands on WhatsApp"
                />
                <div className="flex items-end gap-2">
                    <Button onClick={doSave} disabled={!propertyId || busy !== null} loading={busy === 'save'} className="flex-1">
                        Save CSO + schedule
                    </Button>
                </div>
            </div>

            {/* Active shift summary */}
            {row?.activeShift && (
                <div className="mt-5 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-800/40 px-4 py-3 text-sm">
                    <p className="text-3xs uppercase tracking-widest text-slate-500 dark:text-zinc-500 mb-1.5">
                        Active shift on this estate
                    </p>
                    <p className="text-slate-800 dark:text-zinc-200 font-semibold">{row.activeShift.label}</p>
                    <p className="text-3xs text-slate-500 dark:text-zinc-500 mt-1 leading-relaxed">
                        Issued {fmtDT(row.activeShift.issuedAt)}
                        {row.activeShift.wooshDeliveryStatus ? ` · inbox: ${row.activeShift.wooshDeliveryStatus}` : ''}
                        {row.nextRotationAt ? ` · next rotation ${fmtDT(row.nextRotationAt)}` : ' · manual rotation only'}
                    </p>
                </div>
            )}

            {/* Cycle now */}
            <div className="mt-5 flex flex-wrap items-center gap-3">
                <Button
                    variant="success"
                    size="lg"
                    onClick={doRotate}
                    disabled={!propertyId || busy !== null}
                    loading={busy === 'rotate'}
                >
                    <RefreshIcon className="w-5 h-5" aria-hidden="true" />
                    {row?.activeShift ? 'Cycle / Revoke Credentials Now' : 'Provision first shift'}
                </Button>
                <p className="text-3xs text-slate-500 dark:text-zinc-500 leading-relaxed max-w-md">
                    One click: the old login + every active session + every previous quick-login
                    link die instantly; a fresh set is minted and emailed to the CSO.
                </p>
            </div>

            {/* Revealed once */}
            {revealed && (
                <div className="mt-5 rounded-2xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-900/20 p-4" data-testid="revealed-credentials">
                    <p className="text-sm font-bold text-emerald-800 dark:text-emerald-300 mb-3">
                        Shift #{revealed.shiftNumber} — shown once, copy now
                    </p>
                    <dl className="text-sm space-y-1.5">
                        <div className="flex items-start justify-between gap-3">
                            <dt className="text-slate-600 dark:text-zinc-400">Sign-in email</dt>
                            <dd className="text-right">
                                <span className="font-mono text-xs text-slate-900 dark:text-zinc-100 break-all">{revealed.email}</span>
                                {' '}
                                <Button variant="ghost" size="sm" aria-label="Copy email" onClick={() => copy(revealed.email, 'email')}>
                                    <ClipboardIcon className="w-4 h-4" aria-hidden="true" />
                                    {copied === 'email' ? 'Copied' : 'Copy'}
                                </Button>
                            </dd>
                        </div>
                        <div className="flex items-start justify-between gap-3">
                            <dt className="text-slate-600 dark:text-zinc-400">Shift password</dt>
                            <dd className="text-right">
                                <span className="font-mono text-xs text-emerald-800 dark:text-emerald-300" data-testid="revealed-password">{revealed.password}</span>
                                {' '}
                                <Button variant="ghost" size="sm" aria-label="Copy password" onClick={() => copy(revealed.password, 'pw')}>
                                    <ClipboardIcon className="w-4 h-4" aria-hidden="true" />
                                    {copied === 'pw' ? 'Copied' : 'Copy'}
                                </Button>
                            </dd>
                        </div>
                        <div className="flex items-start justify-between gap-3">
                            <dt className="text-slate-600 dark:text-zinc-400">Quick-login link</dt>
                            <dd className="text-right max-w-[60%]">
                                <span className="font-mono text-xs text-slate-900 dark:text-zinc-100 break-all">{revealed.quickLoginLink}</span>
                                {' '}
                                <Button variant="ghost" size="sm" aria-label="Copy link" onClick={() => copy(revealed.quickLoginLink, 'link')}>
                                    <ClipboardIcon className="w-4 h-4" aria-hidden="true" />
                                    {copied === 'link' ? 'Copied' : 'Copy'}
                                </Button>
                            </dd>
                        </div>
                        <div className="flex items-start justify-between gap-3">
                            <dt className="text-slate-600 dark:text-zinc-400">Link valid until</dt>
                            <dd className="text-slate-900 dark:text-zinc-100 text-right">{fmtDT(revealed.quickLoginExpiresAt)}</dd>
                        </div>
                        <div className="flex items-start justify-between gap-3">
                            <dt className="text-slate-600 dark:text-zinc-400">Sessions revoked</dt>
                            <dd className="text-slate-900 dark:text-zinc-100 text-right">{revealed.revokedSessions} instantly</dd>
                        </div>
                    </dl>
                    <div className="flex flex-wrap gap-2 mt-4">
                        <Button variant="outline" size="sm" onClick={shareWhatsApp}>
                            <PhoneIcon className="w-4 h-4" aria-hidden="true" />
                            WhatsApp to guard
                        </Button>
                        <a
                            href="/sentry"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 text-sm font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors"
                        >
                            <KeyIcon className="w-4 h-4" aria-hidden="true" />
                            Open SentryPass Portal
                        </a>
                    </div>
                    {revealed.nextRotationAt && (
                        <p className="text-3xs text-slate-500 dark:text-zinc-500 mt-3">
                            Next automatic rotation: {fmtDT(revealed.nextRotationAt)}
                        </p>
                    )}
                </div>
            )}
        </section>
    );
};
