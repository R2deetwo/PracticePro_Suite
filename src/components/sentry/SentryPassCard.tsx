/**
 * SentryPassCard — the one-time pass reveal shared by the two Phase 2
 * authors (Sentry standalone productisation Phase 2, brief §7C):
 *   • SentryVisitorAuthorisationPanel — the administrator's pre-authorisation
 *   • SentryWalkInPanel — the gate operator's walk-in recording
 *
 * Shows the credential ONCE: the 6-digit code large (locally rendered — never
 * a third-party QR renderer, the VisitorPortal privacy rule), the Pass ID,
 * who it is for, how long it lasts and who issued it. The actions are the
 * caller's: a WhatsApp share for the client_share pass text, an optional
 * extra action (the gate's "verify & admit") and Done.
 *
 * No QR: the code is the credential; the pass text is what the visitor reads.
 */
import React from 'react';
import { Button } from '../ui';
import { CheckCircleIcon, ClipboardIcon, ShareIcon } from '../../constants';
import { whatsappShareUrl } from '../../utils/whatsappShare';

export interface SentryPassCardProps {
    tokenCode: string;
    passRef?: string | null;
    visitorName: string;
    hostName?: string | null;
    unitName?: string | null;
    expiresAt: number;
    visitType?: 'personal' | 'business';
    /** A second request reused an existing active pass — no duplicate minted. */
    reused?: boolean;
    /** The client_share pass text (undefined for portal_api / none). */
    message?: string;
    /** E.164 visitor phone — pre-fills the wa.me share when present. */
    visitorPhone?: string;
    /** Who authorised: an administrator name, a station name, a shift label. */
    issuedByLabel: string;
    /** Walk-in passes badge differently (recorded at the gate, short window). */
    kind: 'admin' | 'walk_in';
    onDone: () => void;
    /** Extra actions rendered before Done (e.g. "Verify & admit"). */
    children?: React.ReactNode;
    /** Visual register: the dark /sentry portal or the light gate terminal. */
    dark?: boolean;
}

const fmtUntil = (ms: number) =>
    new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export const SentryPassCard: React.FC<SentryPassCardProps> = ({
    tokenCode,
    passRef,
    visitorName,
    hostName,
    unitName,
    expiresAt,
    visitType = 'personal',
    reused = false,
    message,
    visitorPhone,
    issuedByLabel,
    kind,
    onDone,
    children,
    dark = false,
}) => {
    const [copied, setCopied] = React.useState(false);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(tokenCode);
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
        } catch { /* webview without clipboard — select the code manually */ }
    };
    const share = () => {
        if (!message) return;
        window.open(whatsappShareUrl(visitorPhone || null, message), '_blank', 'noopener,noreferrer');
    };

    const text = dark ? 'text-slate-100' : 'text-slate-900';
    const muted = dark ? 'text-slate-400' : 'text-slate-500';
    const codeTone = dark ? 'text-emerald-300 bg-slate-950/60' : 'text-emerald-700 bg-emerald-50';
    const border = dark ? 'border-slate-700' : 'border-emerald-200';

    return (
        <div
            className={`rounded-2xl p-5 border ${dark ? 'bg-slate-900/80 border-slate-700' : 'bg-white border-emerald-200 shadow-soft'}`}
            role="status"
            aria-live="polite"
            data-testid="sentry-pass-card"
            data-kind={kind}
        >
            <div className="flex items-center gap-2 mb-3">
                <CheckCircleIcon className={`w-6 h-6 ${dark ? 'text-emerald-400' : 'text-emerald-600'}`} aria-hidden="true" />
                <h3 className={`font-bold text-base ${text}`}>
                    {reused ? 'Existing pass reused' : kind === 'walk_in' ? 'Walk-in recorded — pass ready' : 'Pass ready'}
                </h3>
            </div>

            <div className="text-center my-3">
                <div className={`inline-block px-6 py-3 rounded-lg border ${border} ${codeTone}`} data-testid="sentry-pass-code">
                    <p className="text-3xl font-black tracking-[0.3em] font-mono select-all">{tokenCode}</p>
                    <p className={`text-2xs font-bold uppercase tracking-wider mt-1 ${muted}`}>Show / enter this code at the gate</p>
                </div>
            </div>

            <dl className={`grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-sm ${text}`}>
                <div className="flex items-center gap-1.5">
                    <dt className={`text-2xs font-bold uppercase tracking-wider w-20 shrink-0 ${muted}`}>Visitor</dt>
                    <dd className="font-semibold truncate">{visitorName}</dd>
                </div>
                {visitType === 'business' && (
                    <div>
                        <span className="text-3xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 font-bold">Business / Delivery</span>
                    </div>
                )}
                <div className="flex items-center gap-1.5">
                    <dt className={`text-2xs font-bold uppercase tracking-wider w-20 shrink-0 ${muted}`}>Host</dt>
                    <dd className="truncate">{hostName || '—'}{unitName ? ` · Unit ${unitName}` : ''}</dd>
                </div>
                <div className="flex items-center gap-1.5">
                    <dt className={`text-2xs font-bold uppercase tracking-wider w-20 shrink-0 ${muted}`}>Valid until</dt>
                    <dd>{fmtUntil(expiresAt)}</dd>
                </div>
                <div className="flex items-center gap-1.5">
                    <dt className={`text-2xs font-bold uppercase tracking-wider w-20 shrink-0 ${muted}`}>{kind === 'walk_in' ? 'Recorded by' : 'Authorised by'}</dt>
                    <dd className="truncate">{issuedByLabel}</dd>
                </div>
                {passRef && (
                    <div className="flex items-center gap-1.5">
                        <dt className={`text-2xs font-bold uppercase tracking-wider w-20 shrink-0 ${muted}`}>Pass ID</dt>
                        <dd className="font-mono text-xs select-all">{passRef}</dd>
                    </div>
                )}
            </dl>

            {message && (
                <div className={`mt-3 rounded-lg p-3 max-h-32 overflow-y-auto custom-scrollbar ${dark ? 'bg-slate-950/60' : 'bg-slate-50'}`}>
                    <p className={`text-xs whitespace-pre-wrap ${dark ? 'text-slate-300' : 'text-slate-600'}`}>{message}</p>
                </div>
            )}

            <div className="flex flex-wrap gap-2 mt-4">
                <Button size="sm" variant="ghost" className="!text-2xs" onClick={copy}>
                    <ClipboardIcon className="w-3.5 h-3.5" aria-hidden="true" /> {copied ? 'Copied' : 'Copy code'}
                </Button>
                {message && (
                    <Button size="sm" variant="primary" className="!text-2xs" onClick={share}>
                        <ShareIcon className="w-3.5 h-3.5" aria-hidden="true" /> Share via WhatsApp
                    </Button>
                )}
                {children}
                <Button size="sm" variant="ghost" className="!text-2xs" onClick={onDone}>
                    Done
                </Button>
            </div>
        </div>
    );
};

export default SentryPassCard;
