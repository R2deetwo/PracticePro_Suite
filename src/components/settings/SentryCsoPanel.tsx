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
    PhoneIcon,
} from '../../constants';
import { whatsappShareUrl } from '../../utils/whatsappShare';
// Standalone plan Phase 3: lightweight estate onboarding (CSV + quick add).
import { parseRosterCsv } from '../../../convex/sentryOnboarding';
import { useMutation as useMutationHook } from 'convex/react';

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
    // GATE LOG RETENTION (2026-12-15, PM/FM cadence brief): per-estate
    // window in days, clamped 30–180 server-side; 90 is the default.
    const [retentionDays, setRetentionDays] = useState<number>(90);
    // SENTRY ACCESS (2026-12-20): the estate's outbound gate-event webhook
    // (saved with the same form; validated server-side by the SSRF guard).
    const [webhookUrl, setWebhookUrl] = useState('');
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
        setRetentionDays(
            typeof current.logRetentionDays === 'number'
                ? Math.min(180, Math.max(30, Math.round(current.logRetentionDays)))
                : 90,
        );
        setWebhookUrl(current.outboundWebhookUrl ?? '');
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
                logRetentionDays: retentionDays,
                // SENTRY ACCESS: the outbound gate-event webhook rides the
                // same save (server-side SSRF guard validates the URL).
                outboundWebhookUrl: webhookUrl.trim() || undefined,
                userEmail,
                sessionToken,
            });
            addToast('CSO, schedule, retention and webhook updated for this estate.', { type: 'success' });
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
        // Mounted inside the SentryPass Portal DisclosureGroup accordion
        // (owner brief 2026-12-15) — the accordion header carries the title;
        // the panel keeps the intro, every control and the live panels.
        <section className="space-y-1">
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
                    label="Outbound gate-event webhook (optional)"
                    type="url"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder="https://pms.example.com/hooks/sentry"
                    hint="Your PMS receives a signed POST on every check-in/check-out (X-Sentry-Sync-Signature-256). Local, private or metadata addresses are rejected."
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
                <div>
                    <Input
                        label="Gate log retention (days)"
                        type="number"
                        min={30}
                        max={180}
                        step={1}
                        value={retentionDays}
                        onChange={(e) => {
                            const n = Number(e.target.value);
                            setRetentionDays(Number.isFinite(n) ? n : 90);
                        }}
                        hint="30–180 · default 90 · concluded gate-log records older than the window are purged daily (each batch audit-logged). NDPA 2023 storage-limitation posture."
                    />
                </div>
                <div className="flex items-end gap-2">
                    <Button onClick={doSave} disabled={!propertyId || busy !== null} loading={busy === 'save'} className="flex-1">
                        Save CSO + schedule
                    </Button>
                </div>
            </div>

            {/* ── SENTRY ACCESS: the standalone estate journey — when this
                workspace has no estates yet (a fresh Sentry Access signup),
                the first estate is created HERE, no Atrium flow needed. */}
            {properties !== null && properties.length === 0 && (
                <SentryEstateCreator
                    firmId={firmId}
                    onCreated={(pid) => setPropertyId(pid)}
                />
            )}

            {/* ── Standalone plan Phase 3: estate onboarding (CSV / quick add) ──
                Onboarding completes in minutes and ends with passes live — no
                rent ledger, no service charge, no lease workflow touched. */}
            {propertyId && <SentryOnboardingCard firmId={firmId} propertyId={propertyId} />}

            {/* ── SENTRY ACCESS: per-estate integration credentials (inbound
                sync secret rotate/reveal/revoke) for the /sentry/sync webhook. */}
            {propertyId && (
                <SentryIntegrationsCard
                    firmId={firmId}
                    propertyId={propertyId}
                    hasSecret={row?.hasInboundSyncSecret === true}
                />
            )}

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

// ─── Standalone plan Phase 3: estate onboarding card (CSV + quick add) ─────
/**
 * CSV import: columns unit, residentName, phone (+ optional externalUnitId
 * with the PMS's own unit code). Re-importing the same roster never
 * duplicates (find-by-phone contacts, find-by-unit-label tenancies).
 * Quick add: the manual single-entry fallback for estates with no roster
 * file. Onboarding ends with passes live — no rent ledger, no service
 * charge, no lease workflow touched.
 */
const SentryOnboardingCard: React.FC<{ firmId: string; propertyId: string }> = ({ firmId, propertyId }) => {
    const { currentUser, bearerToken } = useAuth();
    const { addToast } = useUI();
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    const importRoster = useMutationHook(api.sentryOnboarding.importEstateRoster);
    const quickAdd = useMutationHook(api.sentryOnboarding.quickAddResident);

    const [csv, setCsv] = useState('');
    const [quickUnit, setQuickUnit] = useState('');
    const [quickName, setQuickName] = useState('');
    const [quickPhone, setQuickPhone] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [result, setResult] = useState<string | null>(null);

    const preview = useMemo(() => (csv.trim() ? parseRosterCsv(csv) : null), [csv]);

    const doImport = async () => {
        setBusy('csv');
        setResult(null);
        try {
            const r: any = await importRoster({ firmId, propertyId, csv, userEmail, sessionToken });
            setResult(
                `${r.tenanciesCreated} unit(s) onboarded · ${r.contactsCreated} new resident(s) · ` +
                `${r.tenanciesExisting} already active${r.errors.length ? ` · ${r.errors.length} row(s) skipped` : ''}`
            );
            addToast(`Roster imported — ${r.tenanciesCreated} onboarded.`, { type: 'success' });
        } catch (err: any) {
            addToast(err?.message || 'Import failed — try again.', { type: 'error' });
        } finally {
            setBusy(null);
        }
    };

    const doQuickAdd = async () => {
        setBusy('quick');
        setResult(null);
        try {
            const r: any = await quickAdd({
                firmId, propertyId,
                unit: quickUnit, residentName: quickName, phone: quickPhone,
                userEmail, sessionToken,
            });
            setResult(
                r.tenanciesCreated
                    ? `${quickName} onboarded on Unit ${quickUnit} — passes are live for the estate.`
                    : `Unit ${quickUnit} already has an active resident — nothing duplicated.`
            );
            setQuickUnit(''); setQuickName(''); setQuickPhone('');
            addToast('Resident added.', { type: 'success' });
        } catch (err: any) {
            addToast(err?.message || 'Could not add — try again.', { type: 'error' });
        } finally {
            setBusy(null);
        }
    };

    return (
        <div className="mt-5 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-800/40 p-4" data-testid="sentry-onboarding">
            <p className="text-3xs uppercase tracking-widest text-slate-500 dark:text-zinc-500 mb-3">
                Estate onboarding — units &amp; residents
            </p>

            {/* CSV import */}
            <div className="mb-4">
                <Input
                    label="Roster CSV (unit, residentName, phone[, externalUnitId])"
                    value={csv}
                    onChange={(e) => setCsv(e.target.value)}
                    placeholder={'unit,residentName,phone\nB14,Ada Resident,08031234567\nC3,Bode Ola,07012345678,PMS-U-12'}
                    hint={
                        preview
                            ? `${preview.rows.length} row(s) ready${preview.errors.length ? ` — ${preview.errors.length} bad row(s) will be skipped` : ''}`
                            : 'Paste the roster file, or one resident per line. No rent ledger, no service charge, no lease workflow — just units + residents + passes.'
                    }
                    containerClassName="mb-2"
                />
                <Button variant="outline" size="sm" disabled={!csv.trim() || busy !== null} loading={busy === 'csv'} onClick={doImport}>
                    Import roster
                </Button>
            </div>

            {/* Quick add */}
            <form
                className="grid gap-3 sm:grid-cols-4 items-end"
                onSubmit={(e) => { e.preventDefault(); if (quickUnit.trim() && quickName.trim() && quickPhone.trim()) doQuickAdd(); }}
            >
                <Input label="Unit" value={quickUnit} onChange={(e) => setQuickUnit(e.target.value)} placeholder="B14" />
                <Input label="Resident name" value={quickName} onChange={(e) => setQuickName(e.target.value)} placeholder="Ada Resident" />
                <Input label="Phone" value={quickPhone} onChange={(e) => setQuickPhone(e.target.value)} placeholder="0803…" />
                <div>
                    <Button type="submit" disabled={busy !== null} loading={busy === 'quick'} className="w-full">
                        Quick add
                    </Button>
                </div>
            </form>

            {result && (
                <p className="text-3xs text-emerald-700 dark:text-emerald-400 mt-3" role="status">{result}</p>
            )}
            {preview && preview.errors.length > 0 && (
                <ul className="text-3xs text-amber-700 dark:text-amber-400 mt-2 space-y-0.5">
                    {preview.errors.slice(0, 4).map((e, i) => (
                        <li key={i}>Line {e.line}: {e.reason}</li>
                    ))}
                </ul>
            )}
        </div>
    );
};

// ─── SENTRY ACCESS (2026-12-20): the standalone estate creator ─────────────
/**
 * A Sentry Access workspace with NO estates yet starts here: name the
 * estate (+ optional address) and the engine stands it up — no Atrium
 * property flow, no rent fields, no lease. The estate lands in the picker
 * immediately and roster import is the next step.
 */
const SentryEstateCreator: React.FC<{ firmId: string; onCreated: (propertyId: string) => void }> = ({ firmId, onCreated }) => {
    const { currentUser, bearerToken } = useAuth();
    const { addToast } = useUI();
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;
    const createEstate = useMutationHook(api.sentryOnboarding.createSentryEstate);

    const [open, setOpen] = useState(true);
    const [estateName, setEstateName] = useState('');
    const [estateAddress, setEstateAddress] = useState('');
    const [busy, setBusy] = useState(false);

    const doCreate = async () => {
        setBusy(true);
        try {
            const r: any = await createEstate({
                firmId,
                estateName: estateName.trim(),
                address: estateAddress.trim() || undefined,
                userEmail,
                sessionToken,
            });
            addToast(`${r.estateName} is live — pick it above and onboard the roster.`, { type: 'success', duration: 7000 });
            setEstateName(''); setEstateAddress('');
            setOpen(false);
            onCreated(String(r.propertyId));
        } catch (err: any) {
            addToast(err?.message || 'Could not create the estate — try again.', { type: 'error' });
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="mt-5 rounded-2xl border-2 border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-900/10 p-4" data-testid="sentry-estate-creator">
            {open ? (
                <>
                    <p className="text-3xs uppercase tracking-widest text-emerald-700 dark:text-emerald-400 mb-2 font-bold">
                        First estate — create it here
                    </p>
                    <p className="text-2xs text-slate-600 dark:text-zinc-400 mb-3 leading-relaxed">
                        Sentry Access works standalone: name your estate, onboard the roster,
                        assign the CSO — no Atrium workspace or property record required.
                    </p>
                    <form
                        className="grid gap-3 sm:grid-cols-3 items-end"
                        onSubmit={(e) => { e.preventDefault(); if (estateName.trim().length >= 2) doCreate(); }}
                    >
                        <Input
                            label="Estate name"
                            value={estateName}
                            onChange={(e) => setEstateName(e.target.value)}
                            placeholder="e.g. Palm Grove Court"
                        />
                        <Input
                            label="Address (optional)"
                            value={estateAddress}
                            onChange={(e) => setEstateAddress(e.target.value)}
                            placeholder="e.g. 24 Assembly Way, Lekki"
                        />
                        <div>
                            <Button type="submit" disabled={estateName.trim().length < 2 || busy} loading={busy} className="w-full">
                                Create estate
                            </Button>
                        </div>
                    </form>
                </>
            ) : (
                <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setOpen(true)}
                    className="!text-3xs !font-bold !uppercase !tracking-widest !text-emerald-700 dark:!text-emerald-400"
                >
                    + Add another estate
                </Button>
            )}
        </div>
    );
};

// ─── SENTRY ACCESS (2026-12-20): per-estate integration credentials ────────
/**
 * The /sentry/sync webhook is authenticated with THIS estate's own secret
 * (not one global key). Rotate produces a fresh 256-bit secret shown ONCE,
 * reveal shows the current one (audited), revoke closes the door entirely.
 */
const SentryIntegrationsCard: React.FC<{ firmId: string; propertyId: string; hasSecret: boolean }> = ({ firmId, propertyId, hasSecret }) => {
    const { currentUser, bearerToken } = useAuth();
    const { addToast } = useUI();
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;
    const rotateSecret = useMutationHook(api.sentryPortal.rotateSentrySyncSecret);
    const revealSecret = useMutationHook(api.sentryPortal.revealSentrySyncSecret);

    const [busy, setBusy] = useState<string | null>(null);
    const [secret, setSecret] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);

    const auth = { firmId, propertyId, userEmail, sessionToken };

    const doRotate = async (revokeOnly: boolean) => {
        if (!revokeOnly && !window.confirm(
            revokeOnly ? 'Revoke the estate sync secret?' : 'Rotate the estate sync secret? The previous secret stops working immediately.',
        )) return;
        setBusy(revokeOnly ? 'revoke' : 'rotate');
        try {
            const r: any = await rotateSecret({ ...auth, revokeOnly });
            setSecret(r.secret ?? null);
            setCopied(false);
            if (revokeOnly) {
                addToast('Sync secret revoked — the external system can no longer push status updates.', { type: 'success' });
            } else {
                addToast('New sync secret generated — copy it now, it is shown once.', { type: 'success', duration: 8000 });
            }
        } catch (err: any) {
            addToast(err?.message || 'Could not rotate the secret — try again.', { type: 'error' });
        } finally {
            setBusy(null);
        }
    };

    const doReveal = async () => {
        setBusy('reveal');
        try {
            const r: any = await revealSecret(auth);
            setSecret(r.secret ?? null);
            setCopied(false);
            if (!r.secret) addToast('No sync secret is provisioned for this estate yet — rotate one first.', { type: 'info' });
        } catch (err: any) {
            addToast(err?.message || 'Could not reveal the secret — try again.', { type: 'error' });
        } finally {
            setBusy(null);
        }
    };

    return (
        <div className="mt-5 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-800/40 p-4" data-testid="sentry-integrations">
            <p className="text-3xs uppercase tracking-widest text-slate-500 dark:text-zinc-500 mb-2">
                External system integration — inbound sync
            </p>
            <p className="text-2xs text-slate-600 dark:text-zinc-400 leading-relaxed mb-3">
                Your PMS pushes resident access status to <span className="font-mono">POST /sentry/sync</span> with the
                headers <span className="font-mono">X-Sentry-Estate</span>,{' '}
                <span className="font-mono">X-Sentry-Sync-Signature-256</span> (HMAC-SHA256 of the raw body with this
                secret) and <span className="font-mono">X-Sentry-Sync-Timestamp</span> (epoch ms). Every estate has its
                own secret — rotation kills the old one instantly.
            </p>
            <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => doRotate(false)} loading={busy === 'rotate'}>
                    <KeyIcon className="w-4 h-4" aria-hidden="true" />
                    {hasSecret || secret ? 'Rotate sync secret' : 'Generate sync secret'}
                </Button>
                <Button variant="ghost" size="sm" onClick={doReveal} loading={busy === 'reveal'}>
                    Reveal current
                </Button>
                {(hasSecret || secret) && (
                    <Button variant="ghost" size="sm" onClick={() => doRotate(true)} loading={busy === 'revoke'}>
                        Revoke
                    </Button>
                )}
            </div>
            {secret && (
                <div className="mt-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-900/20 p-3">
                    <p className="text-3xs font-bold text-emerald-800 dark:text-emerald-300 mb-1">
                        {secret ? 'Estate sync secret — copy now, shown this once' : 'Secret revoked'}
                    </p>
                    {secret && (
                        <div className="flex items-center gap-2">
                            <code className="font-mono text-xs text-slate-900 dark:text-zinc-100 break-all" data-testid="revealed-sync-secret">{secret}</code>
                            <Button
                                variant="ghost"
                                size="sm"
                                aria-label="Copy secret"
                                onClick={() => {
                                    try { void navigator.clipboard.writeText(secret); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* webview */ }
                                }}
                            >
                                {copied ? 'Copied' : 'Copy'}
                            </Button>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};
