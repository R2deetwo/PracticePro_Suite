/**
 * SentryWalkInPanel — the walk-in gate flow (Sentry standalone productisation
 * Phase 2; brief §7C, audit §10 item 3).
 * ═══════════════════════════════════════════════════════════════════════
 *
 * A visitor arrives with no pass. Before Phase 2 the gate could only turn
 * them away or record a denial; TASK 94 had removed the visitor-facing
 * "request a pass" desk for good. This panel is the CONFIGURED middle path:
 * when the estate admin has allowed walk-ins (SentryVisitorAuthorisationPanel
 * → sentryPortal.setSentryWalkInPolicy), the signed-in gate operator records
 * the visitor here —
 *
 *   visitorManagement.recordWalkInVisitor mints an ordinary VISITOR pass
 *   (passCategory 'walk_in', a short window) through the SAME shared mint as
 *   the resident path, against the same integrity checks (entitlement, a real
 *   gate session — never anonymous, the estate's walk-in policy, an active
 *   host when one is named, the suspended-unit guard, canonical phone).
 *
 * The new pass then walks the UNCHANGED gate state machine: the panel hands
 * the code back to its host surface (`onRecorded`), which runs verifyToken →
 * the operator approves → checkInVisitor → the gate log carries the record.
 * Disabled estates render the honest "not enabled" line instead of a form
 * that would only fail.
 *
 * Mounted on the /sentry portal (portal session) and the /gatehouse
 * terminal (station session only — the legacy anonymous terminal never
 * mints). The walk-in switch itself lives with the administrator.
 */
import React, { useMemo, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { Button, Input, Select } from '../ui';
import { CheckCircleIcon, GateIcon } from '../../constants';
import { SentryPassCard } from './SentryPassCard';

export interface SentryWalkInPanelProps {
    propertyId: string;
    /** Station session (the /gatehouse tablet). */
    stationToken?: string;
    /** /sentry portal session (CSO or shift). */
    portalToken?: string;
    /** Called with the fresh code so the host surface can verify/admit it. */
    onRecorded?: (code: string) => void;
    /** Visual register: the dark /sentry portal (true) or the light terminal. */
    dark?: boolean;
}

interface RecordedPass {
    tokenCode: string;
    passRef?: string | null;
    expiresAt: number;
    reused?: boolean;
    visitorName?: string;
    hostName?: string | null;
    unitName?: string | null;
    recordedBy?: string;
}

export const SentryWalkInPanel: React.FC<SentryWalkInPanelProps> = ({
    propertyId,
    stationToken,
    portalToken,
    onRecorded,
    dark = false,
}) => {
    const policy = useQuery(
        api.visitorManagement.getEstateWalkInPolicy,
        propertyId ? { propertyId } : 'skip',
    );
    const hostsResult = useQuery(
        api.visitorManagement.listEstateHostsForGate,
        propertyId && (stationToken || portalToken) ? { propertyId, stationToken, portalToken } : 'skip',
    );
    const record = useMutation(api.visitorManagement.recordWalkInVisitor);

    const [open, setOpen] = useState(false);
    const [visitorName, setVisitorName] = useState('');
    const [visitorPhone, setVisitorPhone] = useState('');
    const [hostTenancyId, setHostTenancyId] = useState('');
    const [purpose, setPurpose] = useState('');
    const [visitType, setVisitType] = useState<'personal' | 'business'>('personal');
    const [busy, setBusy] = useState(false);
    const [recorded, setRecorded] = useState<RecordedPass | null>(null);
    const [error, setError] = useState<string | null>(null);

    const allowed = policy?.walkInPolicy === 'allowed';
    const hosts = useMemo(() => hostsResult ?? [], [hostsResult]);

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!visitorName.trim() || busy) return;
        setBusy(true);
        setError(null);
        try {
            const r: any = await record({
                propertyId,
                stationToken,
                portalToken,
                visitorName: visitorName.trim(),
                visitorPhone: visitorPhone.trim() || undefined,
                hostTenancyId: (hostTenancyId || undefined) as any,
                purpose: purpose.trim() || undefined,
                visitType,
            });
            setRecorded(r);
            setVisitorName('');
            setVisitorPhone('');
            setPurpose('');
            onRecorded?.(String(r.tokenCode));
        } catch (err: any) {
            setError(err?.message?.replace(/^Uncaught Error: /, '') || 'Could not record the walk-in — try again.');
        } finally {
            setBusy(false);
        }
    };

    const card = dark ? 'rounded-2xl bg-slate-900/80 border border-slate-800 p-5' : 'bg-white dark:bg-zinc-900 rounded-2xl shadow-soft p-5';
    const title = dark ? 'text-white' : 'text-slate-900 dark:text-white';
    const muted = dark ? 'text-slate-400' : 'text-slate-500 dark:text-zinc-400';

    return (
        <section className={card} aria-label="Walk-in visitor" data-testid="sentry-walk-in" data-allowed={allowed}>
            <div className="flex items-center justify-between gap-3 mb-3">
                <div className="flex items-center gap-2 min-w-0">
                    <GateIcon className={`w-5 h-5 shrink-0 ${dark ? 'text-emerald-400' : 'text-emerald-600 dark:text-emerald-400'}`} aria-hidden="true" />
                    <h2 className={`text-base font-bold truncate ${title}`}>Walk-in visitor (no pass)</h2>
                </div>
                {allowed && !recorded && (
                    <Button
                        size="sm"
                        variant={open ? 'ghost' : 'primary'}
                        className="!text-2xs shrink-0"
                        onClick={() => { setOpen((v) => !v); setError(null); }}
                        aria-expanded={open}
                    >
                        {open ? 'Close' : 'Record a walk-in'}
                    </Button>
                )}
            </div>

            {policy === undefined ? (
                <p className={`text-2xs ${muted}`} aria-busy="true">Checking this estate's walk-in setting…</p>
            ) : !allowed ? (
                <p className={`text-2xs leading-relaxed ${muted}`}>
                    Walk-in recording is not enabled for this estate. A visitor without a pass is directed to their host;
                    if entry should not happen, record a denial. The estate admin enables walk-ins under Sentry admin →
                    Visitor authorisation.
                </p>
            ) : recorded ? (
                <SentryPassCard
                    tokenCode={recorded.tokenCode}
                    passRef={recorded.passRef}
                    visitorName={recorded.visitorName || 'Walk-in visitor'}
                    hostName={recorded.hostName}
                    unitName={recorded.unitName}
                    expiresAt={recorded.expiresAt}
                    visitType={visitType}
                    reused={recorded.reused}
                    issuedByLabel={recorded.recordedBy || 'Gate'}
                    kind="walk_in"
                    dark={dark}
                    onDone={() => { setRecorded(null); setOpen(false); }}
                >
                    {onRecorded && (
                        <Button size="sm" variant="primary" className="!text-2xs" onClick={() => onRecorded(recorded.tokenCode)}>
                            <CheckCircleIcon className="w-3.5 h-3.5" aria-hidden="true" /> Verify &amp; admit
                        </Button>
                    )}
                </SentryPassCard>
            ) : error ? (
                <div>
                    <p role="alert" className={`text-xs font-semibold ${dark ? 'text-rose-300' : 'text-rose-700'}`}>{error}</p>
                    <Button size="sm" variant="ghost" className="!text-2xs mt-2" onClick={() => setError(null)}>Back</Button>
                </div>
            ) : open ? (
                <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2" data-testid="sentry-walk-in-form">
                    <Input label="Visitor name" value={visitorName} onChange={(e) => setVisitorName(e.target.value)} placeholder="Name as given at the gate" required autoFocus />
                    <Input label="Visitor phone (optional)" value={visitorPhone} onChange={(e) => setVisitorPhone(e.target.value)} placeholder="0803…" inputMode="tel" />
                    <Select
                        label="Visiting (optional)"
                        value={hostTenancyId}
                        onChange={(e) => setHostTenancyId(e.target.value)}
                        options={[{ value: '', label: hostsResult === undefined ? 'Loading hosts…' : 'No host named' }, ...hosts.map((h: any) => ({ value: String(h.tenancyId), label: `${h.tenantName || 'Host'} · Unit ${h.unitName ?? ''}` }))]}
                    />
                    <Select
                        label="Visit type"
                        value={visitType}
                        onChange={(e) => setVisitType(e.target.value as 'personal' | 'business')}
                        options={[{ value: 'personal', label: 'Personal / guest' }, { value: 'business', label: 'Business / delivery' }]}
                    />
                    <Input
                        label="Purpose / note for the log (optional)"
                        value={purpose}
                        onChange={(e) => setPurpose(e.target.value)}
                        placeholder="e.g. Delivering a parcel to B14"
                        maxLength={120}
                        containerClassName="sm:col-span-2"
                        hint="The pass is valid for a short window (business visits cap at the estate's tight window)."
                    />
                    <div className="sm:col-span-2 flex justify-end">
                        <Button type="submit" variant="primary" loading={busy} disabled={busy || !visitorName.trim()}>
                            Record walk-in
                        </Button>
                    </div>
                </form>
            ) : (
                <p className={`text-2xs ${muted}`}>
                    Visitor without a code? Record them — a short pass is minted on the spot and verified below before entry.
                </p>
            )}
        </section>
    );
};

export default SentryWalkInPanel;
