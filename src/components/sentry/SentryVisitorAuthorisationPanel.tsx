/**
 * SentryVisitorAuthorisationPanel — ADMIN-authored visitor authorisation + the
 * walk-in gate configuration (Sentry standalone productisation Phase 2; brief
 * §7C, audit §10 item 3).
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Mounted on /sentry/admin (SentryAdminSurface). Until Phase 2 only a
 * signed-in RESIDENT could authorise a visitor (the tenant portal); a
 * standalone organisation has no tenant portal, so nobody could pre-authorise
 * a guest. Now the estate administrator does it here for a host from the
 * directory:
 *
 *   • visitorManagement.issueVisitorPass — the SAME pass pipeline as the
 *     resident path (entitlement, H-1 estate binding, active-host +
 *     suspended-unit guards, canonical phone, validity window, duplicate-pass
 *     guard). The pass verifies, checks in and out through the unchanged gate
 *     state machine; issuedBy/issuedByName name the authorising administrator.
 *   • the per-estate WALK-IN switch (sentryPortal.setSentryWalkInPolicy) —
 *     when allowed, a signed-in gate operator records a visitor who arrived
 *     without a pass right at the gate (SentryWalkInPanel on /gatehouse and
 *     /sentry); when disabled (every pre-Phase-2 estate's default) the gate
 *     refuses. The switch is admin-only — the gate can never flip it.
 *
 * Nothing commercial is shown here (prices/tiers are Phase 3).
 */
import React, { useMemo, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { Button, Input, Select, ToggleSwitch } from '../ui';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { useGatehouseProperties } from '../../hooks/useGatehouseProperties';
import { ShieldCheckIcon } from '../../constants';
import { SentryPassCard } from './SentryPassCard';

const WINDOW_OPTIONS = [
    { value: '1', label: '1 hour' },
    { value: '2', label: '2 hours' },
    { value: '6', label: '6 hours' },
    { value: '12', label: '12 hours' },
    { value: '24', label: '24 hours' },
];

type Delivery = 'client_share' | 'portal_api';
type VisitType = 'personal' | 'business';

interface IssuedPass {
    tokenCode: string;
    passRef?: string | null;
    expiresAt: number;
    reused?: boolean;
    message?: string;
    visitorPhone?: string;
    visitorName?: string;
    hostName?: string | null;
    unitName?: string | null;
    issuedByName?: string;
}

const todayISO = () => new Date().toISOString().slice(0, 10);

export const SentryVisitorAuthorisationPanel: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const { addToast } = useUI();
    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    const properties = useGatehouseProperties(firmId);
    const [propertyId, setPropertyId] = useState('');

    // The estate's ACTIVE hosts (the directory) + its walk-in policy.
    const hostsResult = useQuery(
        api.sentryDirectory.listSentryHosts,
        firmId && propertyId && sessionToken ? { firmId, propertyId, status: 'active', userEmail, sessionToken } : 'skip',
    );
    const policy = useQuery(
        api.visitorManagement.getEstateWalkInPolicy,
        propertyId ? { propertyId } : 'skip',
    );

    const issue = useMutation(api.visitorManagement.issueVisitorPass);
    const setWalkInPolicy = useMutation(api.sentryPortal.setSentryWalkInPolicy);

    const [hostTenancyId, setHostTenancyId] = useState('');
    const [visitorName, setVisitorName] = useState('');
    const [visitorPhone, setVisitorPhone] = useState('');
    const [visitDate, setVisitDate] = useState(todayISO());
    const [windowHours, setWindowHours] = useState('6');
    const [visitType, setVisitType] = useState<VisitType>('personal');
    const [delivery, setDelivery] = useState<Delivery>('client_share');
    const [expectedArrival, setExpectedArrival] = useState('');
    const [accessNote, setAccessNote] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [issued, setIssued] = useState<IssuedPass | null>(null);
    const [walkInAllowed, setWalkInAllowed] = useState(false);

    const hosts = useMemo(() => hostsResult?.hosts ?? [], [hostsResult]);
    const hostOptions = useMemo(
        () => [
            { value: '', label: hostsResult === undefined ? 'Loading hosts…' : 'Who is the visitor coming to?' },
            ...hosts.map((h: any) => ({ value: String(h.tenancyId), label: `${h.residentName || 'Host'} · Unit ${h.unitName ?? ''}` })),
        ],
        [hostsResult, hosts],
    );

    // Policy follows the query until the admin toggles it (optimistic after save).
    React.useEffect(() => {
        setWalkInAllowed(policy?.walkInPolicy === 'allowed');
    }, [policy?.walkInPolicy]);

    const onEstateChange = (value: string) => {
        setPropertyId(value);
        setHostTenancyId('');
        setIssued(null);
    };

    const toggleWalkIn = async (next: boolean) => {
        if (!propertyId || busy) return;
        setBusy('walkin');
        setWalkInAllowed(next);
        try {
            await setWalkInPolicy({
                firmId, propertyId, walkInPolicy: next ? 'allowed' : 'disabled', userEmail, sessionToken,
            });
            addToast(next ? 'Walk-in recording enabled for this facility — the gate can now record walk-ins.' : 'Walk-in recording disabled for this facility.', { type: 'success' });
        } catch (err: any) {
            setWalkInAllowed(!next);
            addToast(err?.message?.replace(/^Uncaught Error: /, '') || 'Could not update the walk-in setting.', { type: 'error' });
        } finally {
            setBusy(null);
        }
    };

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!propertyId || !hostTenancyId || !visitorName.trim() || !visitorPhone.trim() || !visitDate || busy) return;
        setBusy('issue');
        try {
            const r: any = await issue({
                firmId,
                propertyId,
                hostTenancyId: hostTenancyId as any,
                visitorName: visitorName.trim(),
                visitorPhone: visitorPhone.trim(),
                visitDate,
                expiryWindowHours: Number(windowHours),
                deliveryMethod: delivery,
                visitType,
                expectedArrival: expectedArrival.trim() || undefined,
                accessNote: accessNote.trim() || undefined,
                userEmail,
                sessionToken,
            });
            setIssued(r);
            setVisitorName('');
            setVisitorPhone('');
            setExpectedArrival('');
            setAccessNote('');
            addToast(r?.reused ? 'An active pass already existed — reused, no duplicate.' : 'Visitor pass authorised.', { type: 'success' });
        } catch (err: any) {
            addToast(err?.message?.replace(/^Uncaught Error: /, '') || 'Could not authorise the visitor — try again.', { type: 'error' });
        } finally {
            setBusy(null);
        }
    };

    const estateOptions = useMemo(
        () => (properties ?? []).map((p) => ({ value: String(p.id), label: p.name || 'Estate' })),
        [properties],
    );

    return (
        <section aria-label="Visitor authorisation" data-testid="sentry-visitor-authorisation">
            <p className="text-2xs text-slate-500 leading-relaxed mb-4 max-w-3xl">
                Pre-authorise a visitor for one of your hosts. The pass carries the same checks as a resident-issued pass and
                verifies at the gate like any other.
            </p>

            <Select
                label="Facility"
                value={propertyId}
                onChange={(e) => onEstateChange(e.target.value)}
                options={[{ value: '', label: properties === null ? 'Loading facilities…' : 'Choose a facility…' }, ...estateOptions]}
                containerClassName="max-w-sm mb-4"
            />

            {propertyId && (
                <>
                    {/* Walk-in configuration — admin-only, per estate */}
                    <div className="flex items-start justify-between gap-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 mb-4">
                        <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-800">Walk-in visitors at the gate</p>
                            <p className="text-2xs text-slate-500 leading-relaxed mt-0.5 max-w-2xl">
                                When allowed, a signed-in gate operator (a station PIN on the gate tablet, or the /sentry portal) can
                                record a visitor who arrived without a pass — a short walk-in pass that then verifies and checks in
                                like any other. Disabled = the gate can only turn them away or record a denial.
                            </p>
                        </div>
                        <ToggleSwitch
                            checked={walkInAllowed}
                            onChange={toggleWalkIn}
                            disabled={policy === undefined || busy !== null}
                            label="Allow walk-in visitors at the gate"
                        />
                    </div>

                    {issued ? (
                        <SentryPassCard
                            tokenCode={issued.tokenCode}
                            passRef={issued.passRef}
                            visitorName={issued.visitorName || 'Visitor'}
                            hostName={issued.hostName}
                            unitName={issued.unitName}
                            expiresAt={issued.expiresAt}
                            visitType={visitType}
                            reused={issued.reused}
                            message={issued.message}
                            visitorPhone={issued.visitorPhone}
                            issuedByLabel={issued.issuedByName || 'Estate administrator'}
                            kind="admin"
                            onDone={() => setIssued(null)}
                        />
                    ) : hosts.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-5 flex items-start gap-2">
                            <ShieldCheckIcon className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" aria-hidden="true" />
                            <div>
                                <p className="text-xs font-semibold text-slate-700">
                                    {hostsResult === undefined ? 'Loading hosts…' : 'No active hosts at this facility yet.'}
                                </p>
                                <p className="text-2xs text-slate-500 mt-1">Add hosts in the Host directory section, or import the roster under Facilities &amp; credentials.</p>
                            </div>
                        </div>
                    ) : (
                        <form onSubmit={submit} className="rounded-2xl border border-slate-200 bg-white p-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="sentry-authorise-form">
                            <Select
                                label="Host (who the visitor is coming to)"
                                value={hostTenancyId}
                                onChange={(e) => setHostTenancyId(e.target.value)}
                                options={hostOptions}
                                required
                            />
                            <Input label="Visitor name" value={visitorName} onChange={(e) => setVisitorName(e.target.value)} placeholder="Tunde Visitor" required />
                            <Input label="Visitor phone" value={visitorPhone} onChange={(e) => setVisitorPhone(e.target.value)} placeholder="0803…" required inputMode="tel" />
                            <Input label="Visit date" type="date" value={visitDate} onChange={(e) => setVisitDate(e.target.value)} required min={todayISO()} />
                            <Select label="Valid for" value={windowHours} onChange={(e) => setWindowHours(e.target.value)} options={WINDOW_OPTIONS} hint="Business / delivery passes cap at the estate's tight window." />
                            <Select label="Visit type" value={visitType} onChange={(e) => setVisitType(e.target.value as VisitType)} options={[{ value: 'personal', label: 'Personal / guest' }, { value: 'business', label: 'Business / delivery' }]} />
                            <Select
                                label="How the visitor gets the pass"
                                value={delivery}
                                onChange={(e) => setDelivery(e.target.value as Delivery)}
                                options={[
                                    { value: 'client_share', label: 'I share it from my WhatsApp' },
                                    { value: 'portal_api', label: 'Sentry sends it via WhatsApp' },
                                ]}
                            />
                            <Input label="Expected arrival (optional)" value={expectedArrival} onChange={(e) => setExpectedArrival(e.target.value)} placeholder="14:30" inputMode="numeric" />
                            <Input label="Instructions for the gate (optional)" value={accessNote} onChange={(e) => setAccessNote(e.target.value)} placeholder="Gate 2, call on arrival" maxLength={120} />
                            <div className="lg:col-span-3 flex justify-end">
                                <Button
                                    type="submit"
                                    variant="primary"
                                    loading={busy === 'issue'}
                                    disabled={busy !== null || !hostTenancyId || !visitorName.trim() || !visitorPhone.trim() || !visitDate}
                                >
                                    Authorise visitor
                                </Button>
                            </div>
                        </form>
                    )}
                </>
            )}
        </section>
    );
};

export default SentryVisitorAuthorisationPanel;
