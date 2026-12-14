/**
 * GatehouseAccountsPanel — TASK 94 (2026-11-25)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Estate-admin provisioning for Sentry Pass gatehouse stations, mounted on
 * the Security & Access page. The owner's spec:
 *   • Admin Provisioning — an Estate Admin / Property Manager creates a
 *     Gatehouse Account / Guard Station (Main Gate, Gate 1…) with simple
 *     credentials (station + PIN, both revocable and resettable).
 *   • Easy Testing Path — the panel shows the ready-made /gatehouse
 *     terminal URL (copy button) so the owner can provision a station and
 *     walk straight to the gate tablet.
 *
 * PIN RULES: the PIN is shown ONCE at provision/reset time (never stored
* raw — only its salted SHA-256 hash, see convex/gatehouseAccounts.ts).
 *
 * THE LOCK FLIP: while a property has ZERO active stations its terminal
 * stays in the legacy anonymous mode; the first station locks that
 * property's gate endpoints to station sessions. Revoking the last
 * station unlocks the anonymous mode again (documented in the panel).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useMutation, useAction } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { Button, Input, Select } from '../ui';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { GateIcon, KeyIcon, ShieldCheckIcon, ClipboardIcon } from '../../constants';
import { useGatehouseProperties } from '../../hooks/useGatehouseProperties';
// Unified Pass (2026-12-15): the credentials handover shares the audited
// wa.me builder — a text-only share (no phone prefill) so the admin picks
// the guard's chat.
import { whatsappShareUrl } from '../../utils/whatsappShare';

const fmtDT = (ms?: number | null) =>
    ms ? new Date(ms).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : '—';

export const GatehouseAccountsPanel: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const { addToast } = useUI();
    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    const [stationName, setStationName] = useState('');
    const [propertyId, setPropertyId] = useState('');
    const [pinChoice, setPinChoice] = useState('');      // optional admin-chosen PIN
    const [provisioning, setProvisioning] = useState(false);
    const [revealedPin, setRevealedPin] = useState<{ station: string; pin: string } | null>(null);
    const [resettingId, setResettingId] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);
    // Unified Pass: Woosh-provisioned credentials state.
    const [useWoosh, setUseWoosh] = useState(false);
    const [wooshStatus, setWooshStatus] = useState<{ configured: boolean; domain: string | null } | null>(null);
    const [credentials, setCredentials] = useState<{
        station: string;
        pin: string;
        quickAccessUrl: string;
        wooshEmail?: string | null;
    } | null>(null);
    const [rotatingId, setRotatingId] = useState<string | null>(null);

    const accounts = useQuery(
        api.gatehouseAccounts.listGatehouseAccounts,
        // ROUND 20: only subscribe with a verified session. requireFirmUser
        // rejects tokenless callers (demo mode / signed-out views) and a
        // throwing useQuery takes the whole Security & Access page into
        // the error boundary — skip instead, the panel renders empty.
        firmId && sessionToken ? { firmId, userEmail, sessionToken } : 'skip'
    );

    // The firm's properties for the station's estate dropdown — the same
    // id+name picker the gate terminal uses (public, throttled, names only).
    // ROUND 20: mutation directory (write-throttled) — loaded once via the
    // shared hook instead of useQuery.
    const properties = useGatehouseProperties(firmId);

    const provision = useMutation(api.gatehouseAccounts.provisionGatehouseAccount);
    const revoke = useMutation(api.gatehouseAccounts.revokeGatehouseAccount);
    const resetPin = useMutation(api.gatehouseAccounts.resetGatehousePin);
    // Unified Pass: the Woosh-provisioned flow (provision + rotate + revoke).
    const provisionWoosh = useMutation(api.wooshGatehouse.provisionGatehouseStationViaWoosh);
    const rotateWoosh = useMutation(api.wooshGatehouse.rotateGatehouseWooshCredentials);
    const revokeWoosh = useMutation(api.wooshGatehouse.revokeGatehouseWooshAccount);
    const wooshStatusAction = useAction(api.wooshGatehouse.getGatehouseWooshStatus);

    const terminalUrl = useMemo(() => {
        if (!firmId) return '';
        const origin = typeof window !== 'undefined' ? window.location.origin : '';
        return `${origin}/gatehouse?firmId=${firmId}`;
    }, [firmId]);

    // Probe the Woosh integration once on mount (action — it fetches
    // /api/health server-side). Not configured → the toggle stays hidden
    // and the PIN-only path is exactly as before.
    useEffect(() => {
        if (!firmId || !sessionToken) return;
        let cancelled = false;
        wooshStatusAction({ firmId, userEmail, sessionToken })
            .then((res: any) => { if (!cancelled) setWooshStatus({ configured: !!res?.configured, domain: res?.domain ?? null }); })
            .catch(() => { if (!cancelled) setWooshStatus({ configured: false, domain: null }); });
        return () => { cancelled = true; };
    }, [firmId, sessionToken, wooshStatusAction]);

    const handleProvision = async () => {
        const name = stationName.trim();
        if (!name || !propertyId) {
            addToast('Pick the estate and name the station (e.g. Main Gate).', { type: 'error' });
            return;
        }
        setProvisioning(true);
        try {
            if (useWoosh) {
                // Unified Pass: provision with a dedicated Woosh email identity.
                const estate = (properties ?? []).find((p: any) => (p.id ?? p._id) === propertyId);
                const out: any = await provisionWoosh({
                    firmId,
                    propertyId,
                    stationName: name,
                    pin: pinChoice.trim() || undefined,
                    estateLabel: estate?.name,
                    quickAccessOrigin: typeof window !== 'undefined' ? window.location.origin : undefined,
                    userEmail,
                    sessionToken,
                });
                const quickAccessUrl = `${typeof window !== 'undefined' ? window.location.origin : ''}${out.quickAccessPath}`;
                setCredentials({ station: out.stationName, pin: out.pin, quickAccessUrl, wooshEmail: out.wooshEmail });
                setRevealedPin({ station: out.stationName, pin: out.pin });
                setStationName('');
                setPinChoice('');
                addToast(`Station "${out.stationName}" created — credentials emailed to ${out.wooshEmail} and shown below.`, { type: 'success', duration: 7000 });
                return;
            }
            const out: any = await provision({
                firmId,
                propertyId,
                stationName: name,
                pin: pinChoice.trim() || undefined,
                userEmail,
                sessionToken,
            });
            setRevealedPin({ station: out.stationName, pin: out.pin });
            setStationName('');
            setPinChoice('');
            addToast(`Station "${out.stationName}" created — give the guard the PIN below.`, { type: 'success' });
        } catch (err: any) {
            addToast(err.message || 'Could not create the station.', { type: 'error' });
        } finally {
            setProvisioning(false);
        }
    };

    // Unified Pass: one-click rotation — fresh PIN (the old one dies
    // instantly), stale mail cleared, fresh credentials email dispatched to
    // the station's Woosh inbox.
    const handleRotate = async (accountId: string, station: string) => {
        setRotatingId(accountId);
        try {
            const out: any = await rotateWoosh({
                firmId,
                accountId: accountId as any,
                quickAccessOrigin: typeof window !== 'undefined' ? window.location.origin : undefined,
                userEmail,
                sessionToken,
            });
            setRevealedPin({ station: out.stationName, pin: out.pin });
            setCredentials({
                station: out.stationName,
                pin: out.pin,
                quickAccessUrl: `${typeof window !== 'undefined' ? window.location.origin : ''}${out.quickAccessPath}`,
                wooshEmail: out.wooshEmail ?? null,
            });
            addToast(`"${station}" credentials rotated — the old PIN died instantly, a fresh copy was emailed.`, { type: 'success', duration: 7000 });
        } catch (err: any) {
            addToast(err.message || 'Could not rotate the credentials.', { type: 'error' });
        } finally {
            setRotatingId(null);
        }
    };

    const handleResetPin = async (accountId: string) => {
        setResettingId(accountId);
        try {
            const out: any = await resetPin({ firmId, accountId: accountId as any, userEmail, sessionToken });
            setRevealedPin({ station: out.stationName, pin: out.pin });
        } catch (err: any) {
            addToast(err.message || 'Could not reset the PIN.', { type: 'error' });
        } finally {
            setResettingId(null);
        }
    };

    const handleRevoke = async (accountId: string, station: string, hasWoosh = false) => {
        try {
            if (hasWoosh) {
                await revokeWoosh({ firmId, accountId: accountId as any, reason: 'Revoked by estate admin', userEmail, sessionToken });
            } else {
                await revoke({ firmId, accountId: accountId as any, reason: 'Revoked by estate admin', userEmail, sessionToken });
            }
            addToast(`Station "${station}" revoked — its tablets log out instantly${hasWoosh ? ' and its credentials inbox was cleared' : ''}.`, { type: 'success' });
        } catch (err: any) {
            addToast(err.message || 'Could not revoke the station.', { type: 'error' });
        }
    };

    // Unified Pass: text-only WhatsApp share of the credentials card — the
    // admin picks the guard's chat; no phone is pre-filled.
    const shareCredentials = () => {
        if (!credentials) return;
        const text = [
            `*GATEHOUSE ACCESS — ${credentials.station}*`,
            `Quick Access Link: ${credentials.quickAccessUrl}`,
            `Station PIN: *${credentials.pin}*`,
            'Sign in with this PIN at the gate terminal.',
        ].join('\n');
        window.open(whatsappShareUrl(undefined, text), '_blank');
    };

    const copyUrl = async () => {
        try {
            await navigator.clipboard.writeText(terminalUrl);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            addToast('Copy failed — select the URL text manually.', { type: 'error' });
        }
    };

    const activeCount = (accounts ?? []).filter((a: any) => a.status === 'active').length;

    return (
        <div className="bg-white dark:bg-zinc-800 rounded-2xl shadow-soft border border-slate-200 dark:border-zinc-700 p-5">
            <div className="flex items-center gap-2 mb-1">
                <div className="w-8 h-8 bg-sky-100 dark:bg-sky-900/30 rounded-lg flex items-center justify-center">
                    <GateIcon className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                </div>
                <h3 className="font-bold text-slate-900 dark:text-white text-base">Gatehouse Stations</h3>
                {activeCount > 0 && (
                    <span className="ml-auto text-2xs font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400">
                        {activeCount} active — gate terminal LOCKED
                    </span>
                )}
                {activeCount === 0 && accounts && accounts.length > 0 && (
                    <span className="ml-auto text-2xs font-bold px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-500 dark:bg-zinc-700 dark:text-zinc-400">
                        all revoked — terminal in open mode
                    </span>
                )}
            </div>
            <p className="text-2xs text-slate-500 dark:text-zinc-400 mb-4 leading-relaxed">
                Each station is one guard post with a PIN. While a station is active, the gate terminal at <code className="px-1 bg-slate-100 dark:bg-zinc-700 rounded">/gatehouse</code> requires the PIN before verifying codes — and can see nothing beyond the verification screen. Zero active stations = the terminal stays in its legacy open mode.
            </p>

            {/* The ready-made terminal URL — the owner's easy test path */}
            {firmId && (
                <div className="mb-4 p-3 rounded-lg bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 flex items-center gap-2">
                    <KeyIcon className="w-4 h-4 text-slate-400 flex-shrink-0" />
                    <code className="text-2xs text-slate-600 dark:text-zinc-300 truncate flex-1">{terminalUrl}</code>
                    <Button size="sm" variant={copied ? 'primary' : 'ghost'} className="!text-2xs" onClick={copyUrl}>
                        <ClipboardIcon className="w-3 h-3" /> {copied ? 'Copied' : 'Copy terminal URL'}
                    </Button>
                </div>
            )}

            {/* Provision form */}
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 items-end">
                <div>
                    <label className="block text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-1">Estate</label>
                    <Select value={propertyId} onChange={(e: any) => setPropertyId(e.target.value)}>
                        <option value="">Choose the estate…</option>
                        {(properties ?? []).map((p: any) => (
                            <option key={p.id ?? p._id} value={p.id ?? p._id}>{p.name}</option>
                        ))}
                    </Select>
                </div>
                <div>
                    <label className="block text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-1">Station name</label>
                    <Input value={stationName} onChange={(e: any) => setStationName(e.target.value)} placeholder="e.g. Main Gate / Gate 1" />
                </div>
                <Button
                    variant="primary"
                    size="md"
                    disabled={provisioning || !stationName.trim() || !propertyId}
                    onClick={handleProvision}
                >
                    {provisioning ? 'Creating…' : 'Add station'}
                </Button>
            </div>
            <div className="mt-2">
                <Input
                    value={pinChoice}
                    onChange={(e: any) => setPinChoice(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="Station PIN (optional — leave blank and we generate a 6-digit PIN)"
                    className="!text-sm"
                />
            </div>

            {/* Unified Pass: Woosh email-credentials toggle (only when the
                deployment carries WOOSH_API_KEY) — a Button-based switch
                (the ui/ layer has no Checkbox primitive, and ADR-0004 bans
                new raw form elements). */}
            {wooshStatus?.configured && (
                <Button
                    variant="bare"
                    onClick={() => setUseWoosh(v => !v)}
                    aria-pressed={useWoosh}
                    className="mt-3 w-full text-left justify-start p-3 rounded-lg bg-sky-50 dark:bg-sky-900/20 border border-sky-200 dark:border-sky-800/60 hover:border-sky-300 dark:hover:border-sky-700 transition-colors"
                >
                    {/* the switch track + thumb */}
                    <span className={`relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full transition-colors ${useWoosh ? 'bg-sky-600' : 'bg-slate-300 dark:bg-zinc-600'}`}>
                        <span className={`absolute h-4 w-4 rounded-full bg-white shadow transition-transform ${useWoosh ? 'translate-x-4' : 'translate-x-0.5'}`} />
                    </span>
                    <span className="text-2xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                        <strong className="text-slate-800 dark:text-zinc-100">Provision a dedicated gatehouse email identity</strong>
                        <span className="block text-slate-500 dark:text-zinc-400">
                            Creates <code className="px-1 bg-slate-100 dark:bg-zinc-700 rounded">gate-&lt;estate&gt;-…@{wooshStatus.domain || 'woosh.dpdns.org'}</code>, emails the Quick Access Link + PIN there, and auto-verifies delivery — ready to hand to gate security or WhatsApp to the guard.
                        </span>
                    </span>
                </Button>
            )}

            {/* Unified Pass: the full credentials card (Quick Access Link +
                PIN + Woosh email) — shown once after provision/rotation. */}
            {credentials && (
                <div className="mt-3 p-4 rounded-lg bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-700/60">
                    <p className="text-2xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mb-2">
                        {credentials.station} — gatehouse login credentials
                    </p>
                    <div className="space-y-2">
                        <div className="flex items-center gap-2">
                            <span className="text-2xs font-bold text-slate-500 dark:text-zinc-400 w-28 flex-shrink-0">Quick Access</span>
                            <code className="text-2xs text-slate-700 dark:text-zinc-200 bg-white dark:bg-zinc-800 px-2 py-1 rounded border border-slate-200 dark:border-zinc-700 truncate flex-1">{credentials.quickAccessUrl}</code>
                            <Button size="sm" variant="ghost" className="!text-3xs flex-shrink-0" onClick={async () => { try { await navigator.clipboard.writeText(credentials.quickAccessUrl); addToast('Link copied.', { type: 'success' }); } catch { addToast('Copy failed — select the text manually.', { type: 'error' }); } }}>
                                <ClipboardIcon className="w-3 h-3" /> Copy
                            </Button>
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="text-2xs font-bold text-slate-500 dark:text-zinc-400 w-28 flex-shrink-0">Station PIN</span>
                            <span className="text-2xl font-black tracking-[0.25em] text-emerald-700 dark:text-emerald-400 select-all">{credentials.pin}</span>
                        </div>
                        {credentials.wooshEmail && (
                            <div className="flex items-center gap-2">
                                <span className="text-2xs font-bold text-slate-500 dark:text-zinc-400 w-28 flex-shrink-0">Email identity</span>
                                <code className="text-2xs text-slate-700 dark:text-zinc-200 bg-white dark:bg-zinc-800 px-2 py-1 rounded border border-slate-200 dark:border-zinc-700 truncate flex-1">{credentials.wooshEmail}</code>
                            </div>
                        )}
                    </div>
                    <div className="flex items-center gap-2 mt-3">
                        <Button size="sm" variant="primary" className="!text-2xs" onClick={shareCredentials}>
                            WhatsApp to guard
                        </Button>
                        <Button size="sm" variant="ghost" className="!text-2xs" onClick={() => setCredentials(null)}>
                            Done
                        </Button>
                    </div>
                    <p className="text-3xs text-slate-500 dark:text-zinc-400 mt-2">
                        The PIN is shown once and emailed to the gatehouse inbox — rotation re-issues a fresh PIN any time guards or vendors change.
                    </p>
                </div>
            )}

            {/* The one-time PIN reveal */}
            {revealedPin && (
                <div className="mt-3 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-700 text-center">
                    <p className="text-2xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mb-1">
                        {revealedPin.station} — PIN shown once, copy it now
                    </p>
                    <p className="text-3xl font-black tracking-[0.3em] text-emerald-700 dark:text-emerald-400 select-all">{revealedPin.pin}</p>
                    <p className="text-3xs text-slate-500 dark:text-zinc-400 mt-1">
                        The PIN is never stored readable — reset it any time if a guard forgets it.
                    </p>
                    <Button size="sm" variant="ghost" className="mt-2 !text-2xs" onClick={() => setRevealedPin(null)}>Done</Button>
                </div>
            )}

            {/* Station list */}
            {accounts && accounts.length > 0 && (
                <div className="mt-4 space-y-1.5">
                    {accounts.map((a: any) => (
                        <div key={a.accountId} className={`flex items-center justify-between gap-2 py-2.5 px-3 rounded-lg ${
                            a.status === 'active'
                                ? 'bg-slate-50 dark:bg-zinc-900/60'
                                : 'bg-slate-50/50 dark:bg-zinc-900/30 opacity-60'
                        }`}>
                            <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                    <ShieldCheckIcon className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                                    <span className="text-sm font-bold text-slate-900 dark:text-white">{a.stationName}</span>
                                    <span className="text-2xs text-slate-500 dark:text-zinc-400 truncate">{a.propertyName}</span>
                                    <span className={`text-3xs px-2 py-0.5 rounded-full font-bold flex-shrink-0 ${
                                        a.status === 'active'
                                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'
                                            : 'bg-zinc-200 text-zinc-500 dark:bg-zinc-700 dark:text-zinc-400'
                                    }`}>
                                        {a.status === 'active' ? 'Active' : 'Revoked'}
                                    </span>
                                    {a.wooshEmail && (
                                        <span
                                            className={`text-3xs px-2 py-0.5 rounded-full font-bold flex-shrink-0 ${
                                                a.wooshDeliveryStatus === 'delivered'
                                                    ? 'bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-400'
                                                    : a.wooshDeliveryStatus?.startsWith('failed')
                                                    ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400'
                                                    : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'
                                            }`}
                                            title={a.wooshEmail}
                                        >
                                            {a.wooshDeliveryStatus === 'delivered' ? 'Email delivered ✓' : a.wooshDeliveryStatus?.startsWith('failed') ? 'Email failed' : 'Email pending…'}
                                        </span>
                                    )}
                                </div>
                                <div className="text-2xs text-slate-400 dark:text-zinc-500 mt-0.5 truncate">
                                    {a.wooshEmail ? `${a.wooshEmail} · ` : ''}Created by {a.createdByName} · last login {fmtDT(a.lastLoginAt)}
                                </div>
                            </div>
                            <div className="flex items-center gap-1 flex-shrink-0">
                                {a.status === 'active' && (
                                    <>
                                        {a.wooshEmail ? (
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                className="!text-2xs"
                                                disabled={rotatingId === a.accountId}
                                                onClick={() => handleRotate(a.accountId, a.stationName)}
                                                title="New PIN + fresh credentials email (old PIN dies instantly)"
                                            >
                                                {rotatingId === a.accountId ? '…' : 'Rotate'}
                                            </Button>
                                        ) : (
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                className="!text-2xs"
                                                disabled={resettingId === a.accountId}
                                                onClick={() => handleResetPin(a.accountId)}
                                            >
                                                {resettingId === a.accountId ? '…' : 'Reset PIN'}
                                            </Button>
                                        )}
                                        <Button
                                            size="sm"
                                            variant="danger-soft"
                                            className="!text-2xs"
                                            onClick={() => handleRevoke(a.accountId, a.stationName, !!a.wooshEmail)}
                                        >
                                            Revoke
                                        </Button>
                                    </>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

export default GatehouseAccountsPanel;
