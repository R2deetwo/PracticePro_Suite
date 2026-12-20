/**
 * SentryPrivacyPanel — data-subject export & erasure (Phase 5, NDPA 2023)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * The organisation-side surface for a named visitor's data rights
 * (convex/sentryPrivacy.ts). An administrator:
 *   1. LOOKS UP a visitor by phone → every record the organisation holds
 *      (passes with their gate stamps, arrival requests raised at the gate);
 *   2. EXPORTS that view — it renders on screen so the organisation can hand it
 *      to the subject (no email leaves the system);
 *   3. REQUESTS erasure → the ledger row carries a HASH of the contact;
 *   4. APPLIES it (re-entering the contact — the hash must match, so a
 *      mistyped number cannot erase the wrong person) → personal data is
 *      scrubbed, the passes revoked, the gate-log FACTS retained;
 *   5. or REFUSES it for a lawful retention hold, recording the reason.
 *
 * HONESTY: this panel makes NO compliance-certification claim. The erasure
 * keeps the operational facts (estate, unit, timestamps) and removes the
 * person; the retention basis is stated in the panel copy itself.
 */
import React from 'react';
import { useConvex, useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { Button, Input } from '../ui';

const fmt = (v?: string | number | null) => (v ? new Date(v).toLocaleString('en-GB') : '—');

interface ExportedPass {
    id: string;
    estate: string | null;
    unit: string | null;
    visitType: string;
    passCategory: string;
    visitorName: string;
    visitorPhone: string;
    status: string;
    visitDate: string;
    issuedAt: string;
    expiresAt: string;
    checkedInAt: string | null;
    checkedOutAt: string | null;
    revokedReason: string | null;
    erased: boolean;
}

interface ExportedArrival {
    id: string;
    estate: string | null;
    unit: string | null;
    visitorName: string;
    visitorPhone: string | null;
    status: string;
    requestedAt: string;
    notes: string | null;
    erased: boolean;
}

export const SentryPrivacyPanel: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const { addToast } = useUI();
    const convex = useConvex();
    const firmId = currentUser?.firmId || '';
    const userEmail = currentUser?.email;
    const sessionToken = bearerToken ?? undefined;

    const [contact, setContact] = React.useState('');
    const [exported, setExported] = React.useState<any>(null);
    const [busy, setBusy] = React.useState<string | null>(null);
    const [refusingId, setRefusingId] = React.useState<string | null>(null);
    const [refusalReason, setRefusalReason] = React.useState('Open incident investigation');

    const requestErasure = useMutation(api.sentryPrivacy.requestSentrySubjectErasure);
    const applyErasure = useMutation(api.sentryPrivacy.applySentrySubjectErasure);
    const refuseErasure = useMutation(api.sentryPrivacy.refuseSentrySubjectErasure);

    const requests = useQuery(
        api.sentryPrivacy.listSentryErasureRequests,
        firmId && userEmail ? { firmId, userEmail, sessionToken } : 'skip',
    ) as any[] | undefined;

    const doLookup = async () => {
        if (!firmId || !contact.trim()) {
            addToast('Enter the visitor\u2019s phone number first.', { type: 'info' });
            return;
        }
        setBusy('export');
        try {
            // The export is a QUERY, fetched on demand through the Convex
            // client — the administrator sees exactly what the organisation
            // holds for that person.
            const out: any = await convex.query(api.sentryPrivacy.exportSentrySubjectData, {
                firmId,
                contact: contact.trim(),
                userEmail,
                sessionToken,
            });
            setExported(out);
            if (out?.counts?.passes === 0 && out?.counts?.arrivalRequests === 0) {
                addToast('No records found for that contact in this organisation.', { type: 'info', duration: 8000 });
            }
        } catch (e: any) {
            addToast(e?.message || 'Lookup failed.', { type: 'error', duration: 9000 });
        } finally {
            setBusy(null);
        }
    };

    const doRequest = async () => {
        if (!firmId || !contact.trim()) return;
        setBusy('request');
        try {
            const r: any = await requestErasure({ firmId, contact: contact.trim(), userEmail, sessionToken });
            addToast(`Erasure request opened (ref ${String(r?.id ?? '').slice(-6)}). Apply it below to scrub the records.`, { type: 'success', duration: 8000 });
        } catch (e: any) {
            addToast(e?.message || 'Could not open the request.', { type: 'error', duration: 9000 });
        } finally {
            setBusy(null);
        }
    };

    const doApply = async (requestId: string) => {
        if (!firmId || !contact.trim()) {
            addToast('Re-enter the visitor\u2019s phone number above — the hash must match the request.', { type: 'info', duration: 9000 });
            return;
        }
        setBusy(`apply:${requestId}`);
        try {
            const r: any = await applyErasure({ firmId, requestId, contact: contact.trim(), userEmail, sessionToken });
            addToast(
                r?.alreadyApplied
                    ? 'This request was already applied.'
                    : `Erasure applied — ${r?.recordsScrubbed ?? 0} record(s) scrubbed, ${r?.auditRowsRedacted ?? 0} audit row(s) redacted. Gate-log facts retained.`,
                { type: 'success', duration: 12000 },
            );
            setExported(null);
        } catch (e: any) {
            addToast(e?.message || 'Could not apply the erasure.', { type: 'error', duration: 12000 });
        } finally {
            setBusy(null);
        }
    };

    const doRefuse = async (requestId: string) => {
        if (!firmId) return;
        const reason = refusalReason.trim();
        if (!reason) {
            addToast('Record the retention basis for the hold first.', { type: 'info', duration: 7000 });
            return;
        }
        setBusy(`refuse:${requestId}`);
        try {
            await refuseErasure({ firmId, requestId, reason, userEmail, sessionToken });
            addToast('Refusal recorded with its retention basis — nothing was scrubbed.', { type: 'info', duration: 9000 });
            setRefusingId(null);
        } catch (e: any) {
            addToast(e?.message || 'Could not record the refusal.', { type: 'error', duration: 9000 });
        } finally {
            setBusy(null);
        }
    };

    // Defensive: the query returns an array; anything else (a loading shape,
    // a skipped subscription) reads as "no requests yet" rather than crashing.
    const requestList: any[] = Array.isArray(requests) ? requests : [];

    if (!firmId) return null;

    const passes: ExportedPass[] = exported?.passes ?? [];
    const arrivals: ExportedArrival[] = exported?.arrivalRequests ?? [];

    return (
        <div className="space-y-6">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
                <p className="font-mono text-2xs uppercase tracking-widest text-slate-400 mb-2">Data-subject requests</p>
                <h3 className="font-display text-lg font-bold text-slate-900 mb-1">Export or erase a visitor&rsquo;s data</h3>
                <p className="text-sm text-slate-600 mb-4">
                    A named visitor can ask for a copy of their data or for its erasure. Look them
                    up by phone, review every record the organisation holds, then request erasure.
                    Applying it removes the personal details (name, phone, pass reference, code and
                    notes) and revokes the passes — the estate, unit and gate timestamps are kept,
                    because a security log that cannot show a visit happened is not a security log.
                    This makes no compliance-certification claim.
                </p>
                <div className="flex flex-col sm:flex-row gap-3">
                    <Input
                        value={contact}
                        onChange={(e: any) => setContact(e.target.value)}
                        placeholder="Visitor phone — 0801… or +234…"
                        aria-label="Visitor phone number"
                    />
                    <Button variant="secondary" size="sm" onClick={doLookup} disabled={busy === 'export'}>
                        {busy === 'export' ? 'Looking up…' : 'Look up'}
                    </Button>
                    <Button variant="dark" size="sm" onClick={doRequest} disabled={busy === 'request' || !contact.trim()}>
                        Request erasure
                    </Button>
                </div>
                {exported && (
                    <p className="text-xs text-slate-500 mt-3">
                        Exported {passes.length} pass(es) and {arrivals.length} arrival request(s) for this
                        contact on {fmt(exported.exportedAt)}. This view is the export — hand it to the subject as-is.
                    </p>
                )}
            </div>

            {exported && (passes.length > 0 || arrivals.length > 0) && (
                <div className="space-y-4">
                    {passes.length > 0 && (
                        <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                            <h4 className="font-semibold text-slate-900 text-sm mb-3">Visitor passes ({passes.length})</h4>
                            <div className="space-y-2">
                                {passes.map((p) => (
                                    <div key={p.id} className="rounded-lg border border-slate-100 p-3 text-xs text-slate-600">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="font-semibold text-slate-900">{p.estate ?? '—'} · {p.unit ?? '—'}</span>
                                            <span className="text-slate-400">·</span>
                                            <span>{p.passCategory}</span>
                                            <span className="text-slate-400">·</span>
                                            <span>{p.status}</span>
                                            {p.erased && <span className="text-2xs font-bold uppercase text-rose-600">erased</span>}
                                        </div>
                                        <p className="mt-1">
                                            Visit {p.visitDate} · issued {fmt(p.issuedAt)} · expires {fmt(p.expiresAt)}
                                        </p>
                                        <p className="mt-0.5">
                                            Checked in {p.checkedInAt ? fmt(p.checkedInAt) : '—'} · checked out {p.checkedOutAt ? fmt(p.checkedOutAt) : '—'}
                                            {p.revokedReason ? ` · ${p.revokedReason}` : ''}
                                        </p>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                    {arrivals.length > 0 && (
                        <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                            <h4 className="font-semibold text-slate-900 text-sm mb-3">Arrival requests at the gate ({arrivals.length})</h4>
                            <div className="space-y-2">
                                {arrivals.map((a) => (
                                    <div key={a.id} className="rounded-lg border border-slate-100 p-3 text-xs text-slate-600">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="font-semibold text-slate-900">{a.estate ?? '—'} · {a.unit ?? '—'}</span>
                                            <span className="text-slate-400">·</span>
                                            <span>{a.status}</span>
                                            {a.erased && <span className="text-2xs font-bold uppercase text-rose-600">erased</span>}
                                        </div>
                                        <p className="mt-1">Requested {fmt(a.requestedAt)}{a.notes ? ` · ${a.notes}` : ''}</p>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            )}

            <div>
                <h3 className="font-display text-base font-bold text-slate-900 mb-1">Erasure requests</h3>
                <p className="text-xs text-slate-500 mb-3">
                    The subject is stored as a hash — the ledger cannot reconstruct a person.
                </p>
                {!requests ? (
                    <p className="text-sm text-slate-500">Loading…</p>
                ) : requestList.length === 0 ? (
                    <p className="text-sm text-slate-500">No erasure requests yet.</p>
                ) : (
                    <ul className="space-y-3">
                        {requestList.map((r: any) => (
                            <li key={r.id} className="rounded-2xl border border-slate-200 bg-white p-4">
                                <div className="flex flex-wrap items-center gap-2 mb-2">
                                    <span className="font-mono text-xs text-slate-500">ref {r.subjectKey}…</span>
                                    <span className={`text-2xs font-bold px-1.5 py-0.5 rounded uppercase tracking-wider ${
                                        r.status === 'applied' ? 'bg-emerald-100 text-emerald-700'
                                            : r.status === 'refused' ? 'bg-rose-100 text-rose-700'
                                                : 'bg-amber-100 text-amber-700'
                                    }`}>
                                        {r.status}
                                    </span>
                                    <span className="text-xs text-slate-500">requested {fmt(r.requestedAt)}</span>
                                </div>
                                {r.status === 'applied' && (
                                    <p className="text-xs text-slate-600 mb-2">{r.recordsScrubbed} record(s) scrubbed · applied {fmt(r.appliedAt)}</p>
                                )}
                                {r.status === 'refused' && (
                                    <p className="text-xs text-slate-600 mb-2">Retention hold: {r.retentionBasis || '—'}</p>
                                )}
                                {r.status === 'requested' && (
                                    <div className="flex gap-2 flex-wrap">
                                        <Button variant="dark" size="sm" onClick={() => doApply(r.id)} disabled={busy === `apply:${r.id}` || !contact.trim()}>
                                            Apply erasure (re-enter the phone above)
                                        </Button>
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            onClick={() => setRefusingId(refusingId === r.id ? null : r.id)}
                                            disabled={busy === `refuse:${r.id}`}
                                        >
                                            Refuse with a retention hold
                                        </Button>
                                    </div>
                                )}
                                {refusingId === r.id && r.status === 'requested' && (
                                    <div className="mt-3 flex flex-col sm:flex-row gap-2">
                                        <Input
                                            value={refusalReason}
                                            onChange={(e: any) => setRefusalReason(e.target.value)}
                                            placeholder="Why the data must be kept (recorded with the request)"
                                            aria-label="Retention basis for the refusal"
                                        />
                                        <Button variant="danger" size="sm" onClick={() => doRefuse(r.id)} disabled={busy === `refuse:${r.id}` || !refusalReason.trim()}>
                                            Record the hold
                                        </Button>
                                    </div>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
};

export default SentryPrivacyPanel;
