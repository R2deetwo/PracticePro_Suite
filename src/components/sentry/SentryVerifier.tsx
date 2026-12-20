/**
 * SentryVerifier — the Verify Visitor Pass screen (CSO brief, Chunk 4)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Focused, mobile-friendly, high contrast — built for gate phones and
 * tablets. Both session kinds (gatehouse + CSO) see it.
 *
 *   • Large 6-digit keypad with big hit targets; auto-verifies at 6 digits.
 *   • Instant lookup: Status (VALID / EXPIRED / ALREADY USED / INVALID),
 *     Visitor Name, Nature of Visit (Personal / Guest vs Business /
 *     Delivery with the time-limit note for deliveries/contractors),
 *     Host, Unit & Estate address, Valid Until.
 *   • One-tap Admit (Check In) / Log Exit (Check Out) — timestamps persist
 *     to Convex and every log row is tagged with the active shift
 *     credential server-side (never client-supplied).
 *   • Phase 2 (walk-in flow): an optional `prefillCode` from the portal hands
 *     a freshly recorded walk-in code to this screen — it lands in the code
 *     box and auto-verifies exactly like a typed one; the operator then
 *     approves. No second verifier, no second code path.
 *
 * COMMERCIAL MODELS: verification is property-scoped server-side, so it
 * works identically whether the estate runs SentryPass estate-wide
 * (included in the service charge) or per-unit (activated on individual
 * resident request) — the verifier never sees or cares which.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { Button } from '../ui';
import {
    CheckIcon,
    ClockIcon,
    KeyIcon,
    MapPinIcon,
    ShieldCheckIcon,
    UserIcon,
    XCircleIcon,
} from '../../constants';

interface VerificationResult {
    valid: boolean;
    reason?: string;
    message?: string;
    visitorName?: string;
    estateName?: string;
    unitName?: string;
    residentName?: string;
    passCategory?: string;
    staffRole?: string;
    issuedByName?: string;
    expectedArrival?: string;
    accessNote?: string;
    visitType?: 'personal' | 'business';
    expiresAt?: number;
    visitDate?: string;
    checkedInAt?: number;
}

const fmtUntil = (ms?: number | null) =>
    ms ? new Date(ms).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : '—';

const fmtClock = (ms?: number | null) =>
    ms ? new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—';

export const SentryVerifier: React.FC<{
    portalToken: string;
    propertyId: string;
    /** A code handed over from elsewhere on the page (the walk-in recorder):
     *  the moment it changes to 6 digits it fills the box and auto-verifies. */
    prefillCode?: string | null;
}> = ({ portalToken, propertyId, prefillCode }) => {
    const [code, setCode] = useState('');
    const [result, setResult] = useState<VerificationResult | null>(null);
    const [checking, setChecking] = useState(false);
    const [acting, setActing] = useState<'in' | 'out' | null>(null);
    const [actionMsg, setActionMsg] = useState<string | null>(null);
    const verify = useMutation(api.visitorManagement.verifyToken);
    const checkIn = useMutation(api.visitorManagement.checkInVisitor);
    const checkOut = useMutation(api.visitorManagement.checkOutVisitor);
    const verifyingRef = useRef(false);

    const runVerify = useCallback(
        async (six: string) => {
            if (verifyingRef.current || six.length !== 6) return;
            verifyingRef.current = true;
            setChecking(true);
            setActionMsg(null);
            try {
                const r = (await verify({
                    tokenCode: six,
                    propertyId,
                    portalToken,
                })) as VerificationResult;
                setResult(r);
            } catch (err: any) {
                setResult({ valid: false, reason: 'error', message: err?.message || 'Verification failed — try again.' });
            } finally {
                setChecking(false);
                verifyingRef.current = false;
            }
        },
        [verify, propertyId, portalToken],
    );

    // Auto-verify the moment the 6th digit lands.
    useEffect(() => {
        if (code.length === 6) void runVerify(code);
    }, [code, runVerify]);

    // Phase 2: a handed-over walk-in code (from SentryWalkInPanel) fills the
    // box and takes the SAME auto-verify path as a typed code. The box keeps
    // its value until the next prefill, so Admit carries the possession proof.
    useEffect(() => {
        if (prefillCode && /^\d{6}$/.test(prefillCode)) {
            setResult(null);
            setActionMsg(null);
            setCode(prefillCode);
        }
    }, [prefillCode]);

    const press = (d: string) => {
        setResult(null);
        setActionMsg(null);
        setCode((c) => (c.length >= 6 ? c : c + d));
    };
    const backspace = () => {
        setResult(null);
        setCode((c) => c.slice(0, -1));
    };

    const doCheckIn = async () => {
        setActing('in');
        setActionMsg(null);
        try {
            const r: any = await checkIn({ tokenCode: code, propertyId, portalToken });
            setActionMsg(
                r?.alreadyCheckedIn
                    ? `Already checked in at ${fmtClock(r.checkedInAt)} — no duplicate recorded.`
                    : `Admitted at ${fmtClock(r?.checkedInAt)}. Timestamped on the estate gate log.`,
            );
            setResult((prev) => (prev ? { ...prev, valid: false, reason: 'used', message: 'Checked in.' } : prev));
        } catch (err: any) {
            setActionMsg(err?.message || 'Check-in failed.');
        } finally {
            setActing(null);
        }
    };

    const doCheckOut = async () => {
        setActing('out');
        setActionMsg(null);
        try {
            const r: any = await checkOut({ tokenCode: code, propertyId, portalToken });
            setActionMsg(`Exit logged at ${fmtClock(r?.checkedOutAt)}.`);
        } catch (err: any) {
            setActionMsg(err?.message || 'Check-out failed.');
        } finally {
            setActing(null);
        }
    };

    const isBusiness = result?.visitType === 'business';
    const onSite = result?.reason === 'already_inside';

    return (
        <section className="rounded-2xl bg-slate-900/80 border border-slate-800 p-5" aria-label="Verify visitor pass">
            <div className="flex items-center gap-2.5 mb-4">
                <KeyIcon className="w-5 h-5 text-emerald-400" aria-hidden="true" />
                <h2 className="text-lg font-bold text-white">Verify Visitor Pass</h2>
                <span className="ml-auto font-mono text-2xs tracking-widest text-slate-500">6-DIGIT CODE</span>
            </div>

            {/* Code display */}
            <div className="flex items-center justify-center gap-2 mb-4" aria-live="polite">
                {Array.from({ length: 6 }).map((_, i) => (
                    <div
                        key={i}
                        className={`w-12 h-14 rounded-lg border-2 flex items-center justify-center text-2xl font-bold transition-colors ${
                            code.length === i && !checking
                                ? 'border-emerald-500 bg-emerald-500/10 text-emerald-300'
                                : code[i]
                                  ? 'border-slate-600 bg-slate-800 text-white'
                                  : 'border-slate-700 bg-slate-800/40 text-slate-600'
                        }`}
                    >
                        {code[i] ? code[i] : '•'}
                    </div>
                ))}
            </div>

            {/* Keypad */}
            <div className="grid grid-cols-3 gap-2.5 max-w-xs mx-auto mb-4">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                    <Button
                        key={d}
                        variant="dark"
                        size="lg"
                        className="h-14 text-xl font-bold"
                        aria-label={`Digit ${d}`}
                        onClick={() => press(d)}
                    >
                        {d}
                    </Button>
                ))}
                <Button
                    variant="ghost"
                    size="lg"
                    className="h-14"
                    aria-label="Clear code"
                    onClick={() => { setCode(''); setResult(null); setActionMsg(null); }}
                >
                    Clear
                </Button>
                <Button variant="dark" size="lg" className="h-14 text-xl font-bold" aria-label="Digit 0" onClick={() => press('0')}>
                    0
                </Button>
                <Button
                    variant="ghost"
                    size="lg"
                    className="h-14 text-xl"
                    aria-label="Backspace"
                    onClick={backspace}
                >
                    ⌫
                </Button>
            </div>

            {checking && (
                <p className="text-center text-sm text-slate-400 mb-3" role="status">Checking code…</p>
            )}

            {/* Result */}
            {result && !checking && (
                <div
                    className={`rounded-2xl border p-4 mb-4 ${
                        result.valid
                            ? 'bg-emerald-500/10 border-emerald-500/30'
                            : onSite
                              ? 'bg-sky-500/10 border-sky-500/30'
                              : 'bg-rose-500/10 border-rose-500/30'
                    }`}
                    role="status"
                >
                    <div className="flex items-center gap-2.5 mb-3">
                        {result.valid ? (
                            <CheckIcon className="w-6 h-6 text-emerald-400" aria-hidden="true" />
                        ) : onSite ? (
                            <ClockIcon className="w-6 h-6 text-sky-400" aria-hidden="true" />
                        ) : (
                            <XCircleIcon className="w-6 h-6 text-rose-400" aria-hidden="true" />
                        )}
                        <span
                            className={`text-xl font-black tracking-wide ${
                                result.valid ? 'text-emerald-300' : onSite ? 'text-sky-300' : 'text-rose-300'
                            }`}
                        >
                            {result.valid ? 'VALID' : onSite ? 'ALREADY USED — ON SITE' : 'INVALID'}
                        </span>
                        {result.reason === 'expired' && <span className="text-sm font-bold text-amber-300">EXPIRED</span>}
                        {result.reason === 'used' && <span className="text-sm font-bold text-slate-300">USED</span>}
                    </div>

                    {result.message && (
                        <p className={`text-sm mb-3 ${result.valid ? 'text-slate-300' : 'text-slate-300'}`}>
                            {result.message}
                        </p>
                    )}

                    {result.valid && (
                        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5 text-sm">
                            <div className="sm:col-span-2 -mt-1">
                                <dt className="text-3xs uppercase tracking-widest text-slate-500">Visitor</dt>
                                <dd className="text-base font-bold text-white">{result.visitorName}</dd>
                            </div>
                            <div>
                                <dt className="text-3xs uppercase tracking-widest text-slate-500">Nature of visit</dt>
                                <dd className="text-slate-100">
                                    {isBusiness ? (
                                        <span className="inline-flex items-center gap-1.5">
                                            <span className="px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-500/30 text-amber-300 text-xs font-bold">
                                                BUSINESS / DELIVERY
                                            </span>
                                            <span className="text-3xs text-amber-300/80">short-window only</span>
                                        </span>
                                    ) : (
                                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/25 text-emerald-300 text-xs font-bold">
                                            PERSONAL / GUEST
                                        </span>
                                    )}
                                    {result.passCategory === 'staff' && (
                                        <span className="ml-2 px-2 py-0.5 rounded-md bg-slate-500/20 border border-slate-500/30 text-slate-300 text-xs font-bold">
                                            STAFF {result.staffRole ? `· ${result.staffRole}` : ''}
                                        </span>
                                    )}
                                </dd>
                            </div>
                            <div>
                                <dt className="text-3xs uppercase tracking-widest text-slate-500">Host</dt>
                                <dd className="text-slate-100 flex items-center gap-1.5">
                                    <UserIcon className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                                    {result.residentName || '—'}
                                </dd>
                            </div>
                            <div className="sm:col-span-2">
                                <dt className="text-3xs uppercase tracking-widest text-slate-500">Unit & estate</dt>
                                <dd className="text-slate-100 flex items-center gap-1.5">
                                    <MapPinIcon className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                                    {result.unitName ? `Unit ${result.unitName}, ` : ''}{result.estateName || '—'}
                                </dd>
                            </div>
                            <div className="sm:col-span-2">
                                <dt className="text-3xs uppercase tracking-widest text-slate-500">Valid until</dt>
                                <dd className="text-slate-100 flex items-center gap-1.5">
                                    <ClockIcon className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                                    {fmtUntil(result.expiresAt)}
                                </dd>
                            </div>
                            {(result.expectedArrival || result.accessNote) && (
                                <div className="sm:col-span-2 pt-1">
                                    {result.expectedArrival && (
                                        <p className="text-3xs text-slate-500">Expected arrival: {result.expectedArrival}</p>
                                    )}
                                    {result.accessNote && (
                                        <p className="text-3xs text-slate-500">Gate note: {result.accessNote}</p>
                                    )}
                                </div>
                            )}
                            {isBusiness && (
                                <p className="sm:col-span-2 text-3xs text-amber-300/80 leading-relaxed pt-1 border-t border-slate-800 mt-1">
                                    Business / Delivery passes carry a tight time window — contractors and
                                    couriers should not remain on site past the Valid Until time above.
                                </p>
                            )}
                        </dl>
                    )}

                    {onSite && (
                        <p className="text-3xs text-slate-400 leading-relaxed">
                            The visitor is checked in and still on site
                            {result.visitType === 'business' && ' — a Business / Delivery pass; watch the time window' }.
                            Use Log Exit when they leave.
                        </p>
                    )}

                    {/* One-tap actions */}
                    <div className="flex gap-3 mt-4">
                        <Button
                            variant="success"
                            disabled={!result.valid || acting !== null}
                            loading={acting === 'in'}
                            onClick={doCheckIn}
                            className="flex-1"
                        >
                            <CheckIcon className="w-4 h-4" aria-hidden="true" />
                            Admit Visitor (Check In)
                        </Button>
                        <Button
                            variant="outline"
                            disabled={acting !== null}
                            loading={acting === 'out'}
                            onClick={doCheckOut}
                            className="flex-1"
                        >
                            <ClockIcon className="w-4 h-4" aria-hidden="true" />
                            Log Exit (Check Out)
                        </Button>
                    </div>
                </div>
            )}

            {/* Action feedback */}
            {actionMsg && (
                <p className="text-sm text-emerald-300 text-center" role="status">{actionMsg}</p>
            )}

            {!result && !checking && (
                <p className="text-3xs text-slate-600 text-center leading-relaxed">
                    Enter the 6-digit access code from the visitor's SentryPass message. Lookups are
                    throttled and every failure is recorded.
                </p>
            )}
        </section>
    );
};
