import React from 'react';
import { useAction, useConvex } from 'convex/react';
import { Button, Select } from '../ui';
import { api } from '../../../convex/_generated/api';
import { useFounderAuth } from '../../admin/FounderContexts';

/**
 * DemoEnvironmentsPanel — the OWNER'S demo environment control room
 * (WP10–WP14, Master Remediation Programme, 2026-12-25).
 *
 * The permanent answer to the 2026-12-24 audit's blocked-tests problem:
 * the owner can provision/inspect/reset the three demo organisations and
 * the Atrium add-on fixture WITHOUT a developer, and retrieve one-time
 * credentials, station PINs and demo CSO OTP codes here.
 *
 * SECURITY CONTRACTS (mirroring convex/demoProvisioning.ts):
 *   • Every call is founder-session-gated server-side (requireFounderCaller
 *     / assertFounderBySession) — this panel is only reachable from the
 *     Founder App, and the backend refuses non-founder callers regardless.
 *   • One-time secrets (new-identity passwords, reset passwords, station
 *     PINs) render ONCE in this panel and are never persisted client-side.
 *   • The register contains NO plaintext secrets — safe to leave open.
 *   • Demo scoping is enforced server-side (.pp-suite.test + demo marker).
 */
const SECTION_TITLE = "text-2xs font-bold uppercase tracking-widest text-slate-400";

const DEMO_CONTACT_EMAILS = [
    'adaeze.nwosu@demo.sentry.pp-suite.test',
];

export const DemoEnvironmentsPanel: React.FC = () => {
    const { bearerToken } = useFounderAuth();
    const convex = useConvex();
    const provisionAction = useAction(api.demoProvisioning.provisionDemoEnvironments);
    const resetCredentialAction = useAction(api.demoProvisioning.resetDemoCredential);

    const [expanded, setExpanded] = React.useState(false);
    const [register, setRegister] = React.useState<any>(null);
    const [busy, setBusy] = React.useState<string | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    const [oneTimeSecrets, setOneTimeSecrets] = React.useState<Array<{ label: string; value: string; at: number }>>([]);
    const [otpEmail, setOtpEmail] = React.useState<string>(DEMO_CONTACT_EMAILS[0]);
    const [otpCodes, setOtpCodes] = React.useState<any>(null);

    const sessionArgs = React.useMemo(
        () => ({ sessionToken: bearerToken ?? undefined }),
        [bearerToken],
    );

    const loadRegister = React.useCallback(async () => {
        try {
            const data = await convex.query(api.demoProvisioning.getDemoAccessRegister, sessionArgs);
            setRegister(data);
        } catch (e: any) {
            setError(e?.message || 'Could not load the demo register.');
        }
    }, [convex, sessionArgs]);

    React.useEffect(() => {
        if (expanded && bearerToken) void loadRegister();
    }, [expanded, bearerToken, loadRegister]);

    const pushSecret = (label: string, value: string) => {
        setOneTimeSecrets((prev) => [{ label, value, at: Date.now() }, ...prev].slice(0, 12));
    };

    const handleProvision = async () => {
        setBusy('provision');
        setError(null);
        try {
            const outcome = await provisionAction({ sessionToken: bearerToken ?? '' });
            for (const identity of outcome.identities || []) {
                const secret = outcome.credentialHandoffs?.[identity.email];
                if (secret) {
                    pushSecret(`NEW — ${identity.name} (${identity.email}) password`, secret);
                }
            }
            for (const station of outcome.stations || []) {
                const pin = outcome.stationPinHandoffs?.[station.station];
                if (pin) pushSecret(`NEW — ${station.station} PIN`, pin);
            }
            await loadRegister();
        } catch (e: any) {
            setError(e?.message || 'Provisioning failed.');
        } finally {
            setBusy(null);
        }
    };

    const handleResetCredential = async (email: string) => {
        setBusy(`reset:${email}`);
        setError(null);
        try {
            const result = await resetCredentialAction({ sessionToken: bearerToken ?? '', email });
            pushSecret(`RESET — ${email} password`, result.oneTimePassword);
            await loadRegister();
        } catch (e: any) {
            setError(e?.message || 'Reset failed.');
        } finally {
            setBusy(null);
        }
    };

    const handleResetPin = async (stationName: string, orgId: string | undefined) => {
        setBusy(`pin:${stationName}`);
        setError(null);
        try {
            const result = await convex.mutation(api.demoProvisioning.resetDemoStationPin, {
                sessionToken: bearerToken ?? undefined,
                stationName,
            });
            pushSecret(`RESET — ${stationName} PIN (organisation ${orgId ?? ''})`, result.oneTimePin);
            await loadRegister();
        } catch (e: any) {
            setError(e?.message || 'PIN reset failed.');
        } finally {
            setBusy(null);
        }
    };

    const handleReadOtp = async () => {
        setBusy('otp');
        setError(null);
        try {
            const data = await convex.query(api.demoProvisioning.readDemoOtpSink, {
                sessionToken: bearerToken ?? undefined,
                email: otpEmail,
            });
            setOtpCodes(data);
        } catch (e: any) {
            setError(e?.message || 'OTP read failed.');
        } finally {
            setBusy(null);
        }
    };

    return (
        <div className="bg-white dark:bg-zinc-800 rounded-2xl border border-slate-200 dark:border-zinc-700 p-5 shadow-sm">
            <div className="flex items-start justify-between gap-3">
                <div>
                    <p className={SECTION_TITLE}>Demo Environments (WP10–WP14)</p>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 max-w-xl">
                        The three demo organisations (Atrium estate, Vega firm, Sentry standalone) plus the
                        Atrium add-on fixture. Provisioning is idempotent and isolated from real customers
                        (<code className="text-3xs">settings.demoEnvironment</code> + synthetic
                        <code className="text-3xs"> .pp-suite.test</code> identities). One-time secrets are shown
                        here only — never stored, logged or committed.
                    </p>
                </div>
                <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setExpanded((v) => !v)}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold flex-shrink-0"
                >
                    {expanded ? 'Collapse' : 'Manage'}
                </Button>
            </div>

            {expanded && (
                <div className="mt-4 space-y-4">
                    {error && (
                        <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2">
                            {error}
                        </div>
                    )}

                    {/* One-time secrets (this panel render only) */}
                    {oneTimeSecrets.length > 0 && (
                        <div className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 p-3">
                            <p className="text-2xs font-black uppercase tracking-widest text-amber-700 dark:text-amber-400 mb-2">
                                One-time credentials — copy now, shown once
                            </p>
                            <div className="space-y-1.5">
                                {oneTimeSecrets.map((s, i) => (
                                    <div key={`${s.at}-${i}`} className="flex items-center justify-between gap-2 text-xs">
                                        <span className="text-slate-600 dark:text-zinc-300 truncate">{s.label}</span>
                                        <code className="font-mono font-bold text-slate-900 dark:text-white select-all">{s.value}</code>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                        <Button
                            type="button"
                            variant="primary"
                            onClick={handleProvision}
                            loading={busy === 'provision'}
                            disabled={busy !== null}
                            className="px-4 py-2 rounded-lg text-xs font-bold"
                        >
                            {busy === 'provision' ? 'Provisioning…' : 'Provision / Repair demo environments'}
                        </Button>
                        <Button
                            type="button"
                            variant="secondary"
                            onClick={loadRegister}
                            loading={busy === 'register'}
                            disabled={busy !== null}
                            className="px-4 py-2 rounded-lg text-xs font-bold"
                        >
                            Refresh register
                        </Button>
                    </div>

                    {/* The register */}
                    {register?.organisations?.map((org: any) => (
                        <div key={org.key} className="rounded-2xl border border-slate-200 dark:border-zinc-700 overflow-hidden">
                            <div className="px-3 py-2 bg-slate-50 dark:bg-zinc-900/60 flex flex-wrap items-center justify-between gap-2">
                                <div>
                                    <p className="text-xs font-black text-slate-700 dark:text-zinc-200">{org.name}</p>
                                    <p className="text-3xs text-slate-400 font-mono">
                                        {org.provisioned ? `${org.productCanonical ?? org.product} · ${org.subscriptionPlan} · org ${org.organisationId}` : 'not provisioned'}
                                        {org.demoMarker ? ' · demo marker ✓' : ''}
                                    </p>
                                </div>
                                {org.sentryEntitlement && (
                                    <span className={`text-3xs font-bold px-2 py-0.5 rounded-full border ${org.sentryEntitlement.trialActive
                                        ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/30'
                                        : 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700'}`}>
                                        VMS {org.sentryEntitlement.addonStatus || '—'}
                                        {org.sentryEntitlement.trialActive ? ' · trial active' : ''}
                                    </span>
                                )}
                            </div>
                            {org.provisioned && (
                                <div className="px-3 py-2 divide-y divide-slate-100 dark:divide-zinc-800">
                                    {org.identities.map((id: any) => (
                                        <div key={id.email} className="py-1.5 flex items-center justify-between gap-2">
                                            <div className="min-w-0">
                                                <p className="text-xs text-slate-700 dark:text-zinc-200 truncate">
                                                    {id.name} <span className="text-3xs uppercase text-slate-400 ml-1">{id.role}{id.operationalRole ? ` · ${id.operationalRole}` : ''}</span>
                                                </p>
                                                <p className="text-3xs text-slate-400 font-mono truncate">{id.email}</p>
                                            </div>
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                onClick={() => handleResetCredential(id.email)}
                                                loading={busy === `reset:${id.email}`}
                                                disabled={busy !== null}
                                                className="text-3xs font-bold px-2 py-1 rounded-md flex-shrink-0"
                                            >
                                                {busy === `reset:${id.email}` ? '…' : 'Reset password'}
                                            </Button>
                                        </div>
                                    ))}
                                    {(org.stations || []).map((st: any) => (
                                        <div key={st.stationName} className="py-1.5 flex items-center justify-between gap-2">
                                            <div className="min-w-0">
                                                <p className="text-xs text-slate-700 dark:text-zinc-200 truncate">{st.stationName}</p>
                                                <p className="text-3xs text-slate-400">{st.loginMethod}</p>
                                            </div>
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                onClick={() => handleResetPin(st.stationName, org.organisationId)}
                                                loading={busy === `pin:${st.stationName}`}
                                                disabled={busy !== null}
                                                className="text-3xs font-bold px-2 py-1 rounded-md flex-shrink-0"
                                            >
                                                {busy === `pin:${st.stationName}` ? '…' : 'Reset PIN'}
                                            </Button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    ))}

                    {/* OTP test inbox */}
                    <div className="rounded-lg border border-slate-200 dark:border-zinc-700 p-3">
                        <p className="text-2xs font-black uppercase tracking-widest text-slate-400 mb-2">CSO OTP test inbox (demo scope only)</p>
                        <div className="flex flex-wrap gap-2 items-center">
                            <Select
                                value={otpEmail}
                                onChange={(e) => setOtpEmail(e.target.value)}
                                options={DEMO_CONTACT_EMAILS.map((e) => ({ value: e, label: e }))}
                                containerClassName="text-xs"
                            />
                            <Button
                                type="button"
                                variant="secondary"
                                onClick={handleReadOtp}
                                loading={busy === 'otp'}
                                disabled={busy !== null}
                                className="px-3 py-1.5 rounded-lg text-xs font-bold"
                            >
                                {busy === 'otp' ? 'Reading…' : 'Read codes'}
                            </Button>
                        </div>
                        {otpCodes && (
                            <div className="mt-2 space-y-1">
                                {(otpCodes.codes || []).length === 0 && (
                                    <p className="text-3xs text-slate-400">No live codes. Request one from the Sentry portal sign-in (the canonical delivery rules — expiry, single use, rate limit — apply).</p>
                                )}
                                {(otpCodes.codes || []).map((c: any, i: number) => (
                                    <p key={i} className="text-xs text-slate-600 dark:text-zinc-300">
                                        <code className="font-mono font-bold text-slate-900 dark:text-white select-all">{c.code}</code>
                                        <span className="text-3xs text-slate-400 ml-2">issued {new Date(c.issuedAt).toLocaleTimeString()} · expires {new Date(c.expiresAt).toLocaleTimeString()}{c.consumedAt ? ' · verified already' : ''}</span>
                                    </p>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

export default DemoEnvironmentsPanel;
