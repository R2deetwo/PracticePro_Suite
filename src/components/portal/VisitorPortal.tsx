/**
 * VisitorPortal — Resident-facing Visitor Code Generation
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Part of the Sentry Pass for gated estates.
 *
 * Features:
 *   - Generate 6-digit visitor access codes
 *   - Two delivery modes: client-share (wa.me link) or portal-API (WhatsApp)
 *   - Auto-fills estate name + address from resident's property
 *   - Active tokens list with revoke button
 *   - History of past tokens
 *
 * Design: matches the portal's card-based layout with emerald accents,
 * rounded-premium cards, and the same icon-tile pattern as DashboardTab.
 */

import React, { useEffect, useState } from 'react';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { Button, Input, Textarea, ToggleSwitch } from '../ui';
import { VisitorIcon, CheckIcon, ClockIcon, SendIcon, ShareIcon, MapPinIcon } from '../../constants';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { useConfirm } from '../ui/ConfirmDialog';
// 2026-11-24 WhatsApp audit: the pass share routes through the shared wa.me
// builder so the VISITOR's phone (Nigerian local formats) normalises — and
// the chat opens prefilled to the person the pass was made for, instead of
// a text-only share the resident then has to aim.
import { whatsappShareUrl } from '../../utils/whatsappShare';
// TASK 94 (2026-11-25): canonical Nigerian phone normalisation — live hint
// in this form + the WhatsApp delivery-status badge on every portal_api
// code (failures are never silent any more).
import { normaliseNgPhone, formatNgPhoneE164 } from '../../utils/ngPhone';
// Unified Pass (2026-12-15): device contact picker for the visitor's name +
// phone — the Capacitor Contacts plugin on the APK, the Contact Picker API
// on supporting browsers, graceful fallback elsewhere. Same pattern as
// ContactForm's "Import from Device".
import { isNativePlatform } from '../../utils/capacitor';

interface VisitorPortalProps {
    firmId: string;
    propertyId: string;
    propertyName?: string;
    propertyAddress?: string;
    unitId?: string;
    unitName?: string;
    residentName?: string;
}

const EXPIRY_OPTIONS = [
    { value: 1,  label: '1 Hour' },
    { value: 2,  label: '2 Hours' },
    { value: 6,  label: '6 Hours' },
    { value: 12, label: '12 Hours' },
    { value: 24, label: '24 Hours' },
];

/**
 * Unified Pass (2026-12-15): the client-side display status for a pass.
 * The stored status is only flipped by the 15-minute server cron, so a
 * pass whose expiresAt has passed still reads "active" until the sweep.
 * The resident list renders the EFFECTIVE status — what the clock says —
 * so a freshly generated pass shows Active with a live countdown and an
 * expired one says Expired immediately.
 */
function effectiveStatus(token: any, now: number): string {
    if (token.status === 'active' && typeof token.expiresAt === 'number' && token.expiresAt <= now) {
        return 'expired';
    }
    return token.status;
}

/** "2h 14m left" for an active pass (null once past expiry). */
function countdownLabel(expiresAt: number, now: number): string | null {
    const msLeft = expiresAt - now;
    if (msLeft <= 0) return null;
    const h = Math.floor(msLeft / 3_600_000);
    const m = Math.floor((msLeft % 3_600_000) / 60_000);
    return h > 0 ? `${h}h ${m}m left` : `${m}m left`;
}

/**
 * TASK 94 (2026-11-25): plain-language mapping of the WhatsApp delivery
 * error classes persisted on each pass (whatsappErrorClass). The portal
 * shows the badge on every portal_api code so failures are never silent —
 * the raw server message rides the tooltip for the technical reader.
 */
function explainDeliveryError(errorClass?: string): string {
    switch (errorClass) {
        case 'invalid_phone': return 'invalid phone number';
        case 'not_configured': return 'WhatsApp not configured on the server';
        case 'quota_exceeded': return 'monthly WhatsApp quota reached';
        case 'plan_upgrade_required':
        case 'payment_issue': return 'WhatsApp plan/billing issue — contact your admin';
        case 'service_unavailable': return 'WhatsApp gateway unreachable';
        case 'window_error': return `outside WhatsApp's 24h window and no approved template yet`;
        case 'template_error':
        case 'template_rejected': return 'template rejected by WhatsApp';
        default: return 'send failed';
    }
}

export const VisitorPortal: React.FC<VisitorPortalProps> = ({
    firmId,
    propertyId,
    propertyName,
    propertyAddress,
    unitId,
    unitName,
    residentName,
}) => {
    const { addToast } = useUI();
    const { confirm, ConfirmDialog } = useConfirm();
    const { currentUser, bearerToken } = useAuth();
    const residentId = currentUser?.id || '';

    // ─── Form state ─────────────────────────────────────────────────────
    // Default expiry window reads from portal settings (admin-configurable
    // via vmsDefaultExpiryHours). Falls back to 6 hours if no setting found.
    const portalSettings = useQuery(api.portals.getFirmPortalSettings, firmId ? { firmId, sessionToken: bearerToken ?? undefined } : 'skip');
    const [visitorName, setVisitorName] = useState('');
    const [visitorPhone, setVisitorPhone] = useState('');
    const [visitDate, setVisitDate] = useState(new Date().toISOString().split('T')[0]);
    const [expiryWindow, setExpiryWindow] = useState(portalSettings?.vmsDefaultExpiryHours ?? 6);
    const [deliveryMethod, setDeliveryMethod] = useState<'client_share' | 'portal_api'>('client_share');
    const [isGenerating, setIsGenerating] = useState(false);
    const [lastGenerated, setLastGenerated] = useState<{ tokenCode: string; passRef?: string; message: string; visitorPhone?: string } | null>(null);
    // ROUND SENTRY 1: optional display-only extras (never widen the window)
    const [expectedArrival, setExpectedArrival] = useState('');
    const [accessNote, setAccessNote] = useState('');
    // Unified Pass (2026-12-15): visit nature + the collapsed "More options"
    // section + a 60s tick that keeps the Active-codes countdown honest
    // without waiting on the 15-minute server cron.
    const [visitType, setVisitType] = useState<'personal' | 'business'>('personal');
    // SENTRY ACCESS (2026-12-20): multi-entry passes — the guest can come
    // and go until the pass expires (check-out returns it to 'active').
    const [reusable, setReusable] = useState(false);
    const [showMoreOptions, setShowMoreOptions] = useState(false);
    const [nowTick, setNowTick] = useState(Date.now());
    const [pickingContact, setPickingContact] = useState(false);

    const businessHours = Math.max(1, Math.min(24, (portalSettings as any)?.vmsBusinessExpiryHours ?? 2));

    // Clock tick — re-renders the countdown + effective status every minute.
    useEffect(() => {
        const t = window.setInterval(() => setNowTick(Date.now()), 60_000);
        return () => window.clearInterval(t);
    }, []);

    // Switching visit nature switches the window preset: Business / Delivery
    // defaults to the estate's tight window (vmsBusinessExpiryHours, 2h by
    // default); Personal / Guest back to the standard default (6h).
    const handleVisitTypeChange = (next: 'personal' | 'business') => {
        setVisitType(next);
        setExpiryWindow(next === 'business'
            ? businessHours
            : (portalSettings?.vmsDefaultExpiryHours ?? 6));
    };

    // TASK 94 (2026-11-25): live preview of the canonical number every
    // pass/WhatsApp send will use — non-silent validation while typing.
    const phonePreview = visitorPhone.trim() ? normaliseNgPhone(visitorPhone) : '';

    // ─── Unified Pass: device contact picker (APK + supporting web) ────
    // Native → @capacitor-community/contacts (permission + pickContact);
    // Web → the Contact Picker API (navigator.contacts.select). Fills the
    // visitor's name + phone in one tap so the default form is two fields
    // + one button.
    const handlePickContact = async () => {
        setPickingContact(true);
        try {
            if (isNativePlatform()) {
                const { Contacts } = await import('@capacitor-community/contacts');
                const perm = await Contacts.requestPermissions();
                if (perm.contacts && perm.contacts !== 'granted') {
                    addToast('Contact access was denied — allow it in Settings to pick visitors from your phone.', { type: 'warning', duration: 6000 });
                    return;
                }
                const { contact } = await Contacts.pickContact({
                    projection: { name: true, phones: true },
                });
                const pickedName: string | undefined = (contact as any)?.name?.display ?? undefined;
                const pickedPhone: string | undefined = contact?.phones?.[0]?.number ?? undefined;
                if (pickedName) setVisitorName(pickedName);
                if (pickedPhone) setVisitorPhone(pickedPhone);
                if (!pickedName && !pickedPhone) {
                    addToast('That contact has no name or phone number.', { type: 'warning' });
                } else {
                    addToast('Visitor details imported from your contacts.', { type: 'success' });
                }
                return;
            }
            const nav: any = navigator;
            if (nav.contacts?.select) {
                const picked = await nav.contacts.select(['name', 'tel'], { multiple: false });
                const c: any = picked?.[0];
                if (!c) return; // user dismissed the picker
                const pickedName: string | undefined = Array.isArray(c.name) ? c.name[0] : c.name;
                const pickedPhone: string | undefined = Array.isArray(c.tel) ? c.tel[0] : c.tel;
                if (pickedName) setVisitorName(pickedName);
                if (pickedPhone) setVisitorPhone(pickedPhone);
                if (!pickedName && !pickedPhone) {
                    addToast('That contact has no name or phone number.', { type: 'warning' });
                }
            } else {
                addToast('Contact picking is not supported on this browser — type the number instead.', { type: 'info', duration: 6000 });
            }
        } catch (err: any) {
            if (err?.message !== 'User cancelled picker' && err?.name !== 'AbortError') {
                addToast(err?.message || 'Could not open the contact picker.', { type: 'error' });
            }
        } finally {
            setPickingContact(false);
        }
    };

    // ─── Mutations ──────────────────────────────────────────────────────
    const generateToken = useMutation(api.visitorManagement.generateVisitorToken);
    const revokeToken = useMutation(api.visitorManagement.revokeVisitorToken);
    // ─── Queries ────────────────────────────────────────────────────────
    const activeTokens = useQuery(
        api.visitorManagement.getResidentTokens,
        firmId && residentId ? { firmId, residentId, status: 'active', userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) } : 'skip'
    );
    const pastTokens = useQuery(
        api.visitorManagement.getResidentTokens,
        firmId && residentId ? { firmId, residentId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) } : 'skip'
    );
    // RESIDENT HISTORY CLEARING (2026-12-15): clears the resident's OWN
    // pass-history view. The estate's CSO/gatehouse audit chain is never
    // touched — clearing a view is not a retention event.
    const clearHistory = useMutation(api.visitorManagement.clearMyVisitorPassHistory);
    const [clearingHistory, setClearingHistory] = useState(false);
    const handleClearHistory = async () => {
        if (clearingHistory) return;
        setClearingHistory(true);
        try {
            await clearHistory({ firmId, residentId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) });
            addToast('Your pass history view is cleared. Your estate\'s security log is unaffected — it follows the estate\'s retention policy.', { type: 'success', duration: 6000 });
        } catch (err: any) {
            addToast(err?.message || 'Could not clear your history — try again.', { type: 'error' });
        } finally {
            setClearingHistory(false);
        }
    };

    // ─── Handlers ───────────────────────────────────────────────────────
    const handleGenerate = async () => {
        if (!visitorName.trim() || !visitorPhone.trim()) {
            addToast('Please enter visitor name and phone number.', { type: 'error' });
            return;
        }
        if (deliveryMethod === 'portal_api' && !visitorPhone.trim()) {
            addToast('Phone number is required for portal delivery.', { type: 'error' });
            return;
        }

        setIsGenerating(true);
        try {
            const result = await generateToken({
                firmId,
                propertyId,
                unitId,
                residentId,
                visitorName: visitorName.trim(),
                visitorPhone: visitorPhone.trim(),
                visitDate,
                expiryWindowHours: expiryWindow,
                deliveryMethod,
                sessionToken: (bearerToken ?? undefined),
                expectedArrival: expectedArrival.trim() || undefined,
                accessNote: accessNote.trim() || undefined,
                visitType,
                reusable: reusable || undefined,
            });

            if ((result as any).reused) {
                // DUPLICATE-PASS GUARD hit — the server reused the visitor's
                // existing active pass instead of creating a second record.
                addToast(`An active pass for ${visitorName.trim()} on ${visitDate} already exists — code ${result.tokenCode} reused, no duplicate created.`, { type: 'info', duration: 7000 });
            } else if (deliveryMethod === 'client_share' && result.message) {
                setLastGenerated({ tokenCode: result.tokenCode!, passRef: (result as any).passRef, message: result.message, visitorPhone: visitorPhone.trim() || undefined });
            } else if (deliveryMethod === 'portal_api') {
                addToast(`Code ${result.tokenCode} sent to ${visitorPhone} via WhatsApp.`, { type: 'success' });
            } else {
                addToast(`Visitor code generated: ${result.tokenCode}`, { type: 'success' });
            }

            // Reset form
            setVisitorName('');
            setVisitorPhone('');
            setExpectedArrival('');
            setAccessNote('');
        } catch (err: any) {
            addToast(err.message || 'Failed to generate code.', { type: 'error' });
        } finally {
            setIsGenerating(false);
        }
    };

    const handleShareViaWhatsApp = () => {
        if (!lastGenerated) return;
        // 2026-11-24: prefill the VISITOR's chat when their phone is on the
        // pass (normalised 080… → 23480…); without a phone it stays a
        // text-only share (the resident picks the chat in WhatsApp).
        const url = whatsappShareUrl(lastGenerated.visitorPhone, lastGenerated.message);
        window.open(url, '_blank');
    };

    const handleRevoke = async (tokenId: string, name: string) => {
        const ok = await confirm({
            title: 'Revoke Visitor Code',
            message: `Revoke visitor code for ${name}? They will not be able to enter.`,
            confirmLabel: 'Revoke',
            danger: true,
        });
        if (!ok) return;
        try {
            await revokeToken({ tokenId: tokenId as any, reason: 'Revoked by resident', residentId, sessionToken: (bearerToken ?? undefined) });
            addToast('Code revoked.', { type: 'success' });
        } catch (err: any) {
            addToast(err.message || 'Failed to revoke.', { type: 'error' });
        }
    };

    // TASK 94 (2026-11-25): the resident-approval arrival-request flow is
    // retired — guests get their pass from the resident ahead of arrival.
    // This portal is the dispatch surface; no request decisions live here.

    // ─── Render ─────────────────────────────────────────────────────────
    return (
        <>
        <div className="space-y-5">
            {/* Hero header */}
            <div className="bg-gradient-to-br from-emerald-600 to-teal-700 rounded-premium shadow-premium p-6 text-white">
                <div className="flex items-center gap-3 mb-2">
                    <div className="w-12 h-12 bg-white/20 rounded-icon flex items-center justify-center backdrop-blur-sm">
                        <VisitorIcon className="w-6 h-6 text-white" />
                    </div>
                    <div>
                        <h2 className="text-xl sm:text-3xl font-bold tracking-tight">Visitor Codes</h2>
                        <p className="text-emerald-100 text-xs">{propertyName || 'Your Estate'} · {unitName || 'Resident'}</p>
                    </div>
                </div>
                <p className="text-emerald-50 text-sm mt-2">
                    Generate a 6-digit entry code for your visitor. Share it instantly or let us send it for you.
                </p>
            </div>

            {/* Generated code share sheet — appears after client_share generation */}
            {lastGenerated && (
                <div className="bg-white dark:bg-zinc-800 rounded-2xl shadow-soft border border-emerald-200 dark:border-emerald-700/40 p-5 animate-in fade-in zoom-in duration-300">
                    <div className="flex items-center gap-2 mb-3">
                        <div className="w-8 h-8 bg-emerald-100 dark:bg-emerald-900/30 rounded-lg flex items-center justify-center">
                            <CheckIcon className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                        </div>
                        <h3 className="font-bold text-slate-900 dark:text-white text-base">Code Ready!</h3>
                    </div>
                    <div className="text-center my-4">
                        <div className="text-4xl font-black tracking-[0.3em] text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20 rounded-lg py-4">
                            {lastGenerated.tokenCode}
                        </div>
                    </div>
                    {/* Access code display. PRIVACY FIX: this previously
                        rendered the QR via a THIRD-PARTY API
                        (api.qrserver.com) — leaking live access codes to an
                        external service and breaking offline. The 6-digit code
                        IS the credential (gatehouse verifies by code entry),
                        so we render it large locally instead. */}
                    <div className="flex justify-center mb-3">
                        <div className="px-6 py-4 bg-white rounded-lg border border-slate-200 dark:border-zinc-700">
                            <p className="text-3xl font-black tracking-[0.3em] text-slate-900 text-center font-mono select-all">
                                {lastGenerated.tokenCode}
                            </p>
                            <p className="text-2xs text-slate-400 text-center mt-1.5 font-bold uppercase tracking-wider">Show / enter this code at the gate</p>
                        </div>
                    </div>
                    <div className="bg-slate-50 dark:bg-zinc-900 rounded-lg p-3 mb-3 max-h-32 overflow-y-auto">
                        <p className="text-xs text-slate-600 dark:text-zinc-400 whitespace-pre-wrap">{lastGenerated.message}</p>
                    </div>
                    {lastGenerated.passRef && (
                        <div className="bg-slate-50 dark:bg-zinc-900 rounded-lg p-3 mb-3 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                                <p className="text-2xs font-bold uppercase tracking-wider text-slate-400">Pass ID</p>
                                <p className="text-sm font-mono font-bold tracking-wider text-slate-700 dark:text-zinc-300 select-all">{lastGenerated.passRef}</p>
                            </div>
                            <p className="text-2xs text-slate-400 text-right flex-shrink-0 max-w-[10rem]">The 6-digit code or this ID both work at the gate.</p>
                        </div>
                    )}
                    <div className="flex gap-2">
                        <button
                            onClick={handleShareViaWhatsApp}
                            className="flex-1 px-4 py-2.5 bg-emerald-600 text-white rounded-lg font-bold text-sm hover:bg-emerald-700 transition-colors flex items-center justify-center gap-2"
                        >
                            <ShareIcon className="w-4 h-4" /> Open WhatsApp
                        </button>
                        <button
                            onClick={() => setLastGenerated(null)}
                            className="px-4 py-2.5 bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 rounded-lg font-bold text-sm hover:bg-slate-200 dark:hover:bg-zinc-600 transition-colors"
                        >
                            Done
                        </button>
                    </div>
                </div>
            )}

            {/* Generation form */}
            {!lastGenerated && (
                <div className="bg-white dark:bg-zinc-800 rounded-2xl shadow-soft p-5 space-y-4">
                    <h3 className="font-bold text-slate-900 dark:text-white text-base">Generate New Code</h3>

                    {/* Unified Pass: the nature of the visit — shown to the
                        gate and it sets the validity preset (business passes
                        default to the estate's tight window). */}
                    <div>
                        <label className="block text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-1.5">Visit Type</label>
                        <div className="grid grid-cols-2 gap-2">
                            <Button
                                variant="bare"
                                onClick={() => handleVisitTypeChange('personal')}
                                className={`p-3 rounded-lg border-2 text-left justify-start transition-all ${
                                    visitType === 'personal'
                                        ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-900/20'
                                        : 'border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900'
                                }`}
                            >
                                <span className="block">
                                    <span className={`block text-xs font-bold ${visitType === 'personal' ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-600 dark:text-zinc-300'}`}>Personal / Guest</span>
                                    <span className="block text-2xs text-slate-500 dark:text-zinc-400">Friends &amp; family · standard window</span>
                                </span>
                            </Button>
                            <Button
                                variant="bare"
                                onClick={() => handleVisitTypeChange('business')}
                                className={`p-3 rounded-lg border-2 text-left justify-start transition-all ${
                                    visitType === 'business'
                                        ? 'border-amber-500 bg-amber-50 dark:bg-amber-900/20'
                                        : 'border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900'
                                }`}
                            >
                                <span className="block">
                                    <span className={`block text-xs font-bold ${visitType === 'business' ? 'text-amber-700 dark:text-amber-300' : 'text-slate-600 dark:text-zinc-300'}`}>Business / Delivery</span>
                                    <span className="block text-2xs text-slate-500 dark:text-zinc-400">Couriers &amp; vendors · tight {businessHours}h window</span>
                                </span>
                            </Button>
                        </div>
                    </div>

                    {/* Visitor Name */}
                    <div>
                        <label className="block text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-1.5">Visitor Name</label>
                        <input
                            type="text"
                            value={visitorName}
                            onChange={(e) => setVisitorName(e.target.value)}
                            placeholder="e.g. John Doe"
                            className="w-full px-4 py-3 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-lg text-base text-slate-900 dark:text-white placeholder:text-slate-500 focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
                        />
                    </div>

                    {/* Visitor Phone — TASK 94: live canonical-number preview.
                        Unified Pass: "Pick from Contacts" fills name + phone in
                        one tap (Capacitor Contacts on the APK, Contact Picker
                        API on supporting browsers). */}
                    <div>
                        <div className="flex items-center justify-between mb-1.5 gap-2">
                            <label className="block text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Visitor Phone Number</label>
                            <Button
                                variant="bare"
                                size="sm"
                                onClick={handlePickContact}
                                disabled={pickingContact}
                                className="!text-2xs px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-zinc-700 dark:hover:bg-zinc-600 text-slate-600 dark:text-zinc-300 font-bold flex-shrink-0"
                            >
                                {pickingContact ? 'Opening…' : 'Pick from Contacts'}
                            </Button>
                        </div>
                        <input
                            type="tel"
                            value={visitorPhone}
                            onChange={(e) => setVisitorPhone(e.target.value)}
                            placeholder="0801 234 5678 or +234 801 234 5678"
                            className="w-full px-4 py-3 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-lg text-base text-slate-900 dark:text-white placeholder:text-slate-500 focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
                        />
                        {visitorPhone.trim() && phonePreview ? (
                            <p className="text-2xs text-emerald-600 dark:text-emerald-400 mt-1 font-bold">
                                ✓ Will be sent to {formatNgPhoneE164(phonePreview)}
                            </p>
                        ) : visitorPhone.trim() ? (
                            <p className="text-2xs text-rose-500 mt-1 font-bold">
                                Not a valid Nigerian number yet — local (0801…, 0701…, 0812…, 0901…, 0913…, 020…) or international (+234…).
                            </p>
                        ) : (
                            <p className="text-2xs text-slate-400 mt-1">Nigerian formats all work — 0801… becomes +234 801 … automatically. No double +234 prefixing.</p>
                        )}
                    </div>

                    {/* Visit Date + Expiry */}
                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className="block text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-1.5">Visit Date</label>
                            <input
                                type="date"
                                value={visitDate}
                                onChange={(e) => setVisitDate(e.target.value)}
                                className="w-full px-3 py-3 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-lg text-base text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
                            />
                        </div>
                        <div>
                            <label className="block text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-1.5">Valid For</label>
                            <select
                                value={expiryWindow}
                                onChange={(e) => setExpiryWindow(parseInt(e.target.value))}
                                className="w-full px-3 py-3 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-lg text-base text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
                            >
                                {EXPIRY_OPTIONS.map(opt => (
                                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                                ))}
                            </select>
                            {visitType === 'business' && expiryWindow > businessHours && (
                                <p className="text-2xs text-amber-600 dark:text-amber-400 mt-1 font-bold">
                                    Business passes are capped at {businessHours}h — the code will expire {businessHours}h after you generate it.
                                </p>
                            )}
                            {visitType === 'business' && expiryWindow <= businessHours && (
                                <p className="text-2xs text-slate-400 mt-1">Business / Delivery — tight window, badged at the gate.</p>
                            )}
                        </div>
                    </div>

                    {/* SENTRY ACCESS: multi-entry pass toggle — one pass for a
                        guest who will come and go (driver, carer, family
                        helper). The pass re-opens at every check-out until
                        it expires; revoke still works at any time. */}
                    <div className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900">
                        <ToggleSwitch
                            checked={reusable}
                            onChange={setReusable}
                            label="Multi-entry pass"
                        />
                        <span className="block">
                            <span className="block text-xs font-bold text-slate-700 dark:text-zinc-200">Multi-entry pass</span>
                            <span className="block text-2xs text-slate-500 dark:text-zinc-400">The same code works for every arrival until it expires — for a guest coming and going through the day. Leave it off for a single visit.</span>
                        </span>
                    </div>

                    {/* Delivery Mode Selector — WhatsApp-first (Unified Pass):
                        the resident's own WhatsApp (client_share) is the PRIMARY,
                        reliable path: it opens a prefilled chat with the visitor
                        and never touches the WhatsApp Cloud API's 24-hour
                        customer-service window. Portal-API sends stay as the
                        quota-backed backup. */}
                    <div>
                        <label className="block text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-2">Delivery Method</label>
                        <div className="grid grid-cols-2 gap-2">
                            <button
                                onClick={() => setDeliveryMethod('client_share')}
                                className={`p-3 rounded-lg border-2 text-left transition-all ${
                                    deliveryMethod === 'client_share'
                                        ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-900/20'
                                        : 'border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900'
                                }`}
                            >
                                <div className="flex items-center gap-2 mb-1">
                                    <ShareIcon className={`w-4 h-4 ${deliveryMethod === 'client_share' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}`} />
                                    <span className={`text-xs font-bold ${deliveryMethod === 'client_share' ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-600 dark:text-zinc-300'}`}>Send via WhatsApp</span>
                                    <span className="text-3xs px-1.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400 font-bold">Primary</span>
                                </div>
                                <p className="text-2xs text-slate-500 dark:text-zinc-400">Opens WhatsApp on your phone — straight from your own chat. No cost, no 24-hour window blocks.</p>
                            </button>
                            <button
                                onClick={() => setDeliveryMethod('portal_api')}
                                className={`p-3 rounded-lg border-2 text-left transition-all ${
                                    deliveryMethod === 'portal_api'
                                        ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-900/20'
                                        : 'border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900'
                                }`}
                            >
                                <div className="flex items-center gap-2 mb-1">
                                    <SendIcon className={`w-4 h-4 ${deliveryMethod === 'portal_api' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}`} />
                                    <span className={`text-xs font-bold ${deliveryMethod === 'portal_api' ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-600 dark:text-zinc-300'}`}>Send from Portal</span>
                                </div>
                                <p className="text-2xs text-slate-500 dark:text-zinc-400">We send it directly. Uses WhatsApp quota — may hit the 24h window.</p>
                            </button>
                        </div>
                    </div>

                    {/* ROUND SENTRY 1 + Unified Pass: expected arrival + gate
                        instructions collapsed under "More options (optional)"
                        so the default form is fast — name, phone, type, share. */}
                    <div className="grid grid-cols-1 gap-3">
                        <Button
                            variant="bare"
                            onClick={() => setShowMoreOptions(v => !v)}
                            aria-expanded={showMoreOptions}
                            className="justify-between w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors !text-xs font-bold"
                        >
                            <span>More options (optional)</span>
                            <svg
                                className={`w-3.5 h-3.5 transition-transform ${showMoreOptions ? 'rotate-180' : ''}`}
                                viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round"
                            >
                                <polyline points="6 9 12 15 18 9" />
                            </svg>
                        </Button>
                        {showMoreOptions && (
                            <>
                                <div>
                                    <label className="block text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-1.5">Expected Arrival (optional)</label>
                                    <Input
                                        type="time"
                                        value={expectedArrival}
                                        onChange={(e: any) => setExpectedArrival(e.target.value)}
                                        placeholder="--:--"
                                    />
                                    <p className="text-2xs text-slate-400 mt-1">Shown to the gate — never widens the code's validity window.</p>
                                </div>
                                <div>
                                    <label className="block text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-1.5">Instructions for the gate (optional)</label>
                                    <Textarea
                                        value={accessNote}
                                        onChange={(e: any) => setAccessNote(e.target.value)}
                                        placeholder="e.g. Delivery to door 2 — call on arrival"
                                        rows={2}
                                        maxLength={120}
                                    />
                                </div>
                            </>
                        )}
                    </div>

                    {/* Auto-filled address preview */}
                    <div className="bg-slate-50 dark:bg-zinc-900 rounded-lg p-3 flex items-start gap-2">
                        <MapPinIcon className="w-4 h-4 text-emerald-500 flex-shrink-0 mt-0.5" />
                        <div className="min-w-0">
                            <p className="text-2xs font-bold text-slate-400 uppercase tracking-wider">Auto-filled Address</p>
                            <p className="text-xs text-slate-700 dark:text-zinc-300">
                                {propertyName}{unitName ? ` · ${unitName}` : ''}{propertyAddress ? ` · ${propertyAddress}` : ''}
                            </p>
                        </div>
                    </div>

                    {/* Generate button */}
                    <button
                        onClick={handleGenerate}
                        disabled={isGenerating || !visitorName.trim() || !visitorPhone.trim()}
                        className="w-full px-6 py-3 bg-emerald-600 text-white rounded-lg font-bold text-sm hover:bg-emerald-700 disabled:bg-slate-300 dark:disabled:bg-zinc-700 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
                    >
                        {isGenerating ? (
                            <>
                                <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                                </svg>
                                Generating...
                            </>
                        ) : (
                            <>
                                <VisitorIcon className="w-4 h-4" /> Generate Code
                            </>
                        )}
                    </button>
                </div>
            )}

            {/* Active tokens — Unified Pass: the badge shows the EFFECTIVE
                status (the clock, not the 15-minute cron sweep) so a fresh
                pass reads Active with a live countdown, and a lapsed one
                reads Expired the minute it lapses. */}
            {activeTokens && activeTokens.length > 0 && (
                <div className="bg-white dark:bg-zinc-800 rounded-2xl shadow-soft p-5">
                    <h3 className="font-bold text-slate-900 dark:text-white text-base mb-3">Active Codes ({activeTokens.length})</h3>
                    <div className="space-y-2">
                        {activeTokens.map((token: any) => {
                            const status = effectiveStatus(token, nowTick);
                            const countdown = status === 'active' ? countdownLabel(token.expiresAt, nowTick) : null;
                            return (
                            <div key={token._id} className={`flex items-center justify-between p-3 rounded-lg border ${
                                status === 'active'
                                    ? 'bg-emerald-50 dark:bg-emerald-900/10 border-emerald-100 dark:border-emerald-700/30'
                                    : 'bg-slate-50 dark:bg-zinc-900/40 border-slate-200 dark:border-zinc-700/50'
                            }`}>
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                                        <span className="font-bold text-slate-900 dark:text-white text-sm">{token.visitorName}</span>
                                        <span className={`text-lg font-black tracking-widest ${status === 'active' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}`}>{token.tokenCode}</span>
                                        {(token.visitType ?? 'personal') === 'business' && (
                                            <span className="text-3xs px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 font-bold">Business / Delivery</span>
                                        )}
                                        {status !== 'active' && (
                                            <span className="text-3xs px-1.5 py-0.5 rounded-full bg-slate-200 dark:bg-zinc-700 text-slate-500 dark:text-zinc-400 font-bold">Expired</span>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-2 text-2xs text-slate-500 dark:text-zinc-400 flex-wrap">
                                        <ClockIcon className="w-3 h-3" />
                                        {status === 'active' ? (
                                            <>
                                                <span className="text-emerald-600 dark:text-emerald-400 font-bold">{countdown}</span>
                                                <span>· expires {new Date(token.expiresAt).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                                            </>
                                        ) : (
                                            <span>expired {new Date(token.expiresAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                                        )}
                                        {token.expectedArrival && <span>· ~{token.expectedArrival}</span>}
                                        {token.deliveryMethod === 'portal_api' && (token as any).whatsappSentAt && (
                                            <span className="px-1.5 py-0.5 bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400 rounded-full font-bold">Delivered ✓</span>
                                        )}
                                        {token.deliveryMethod === 'portal_api' && !(token as any).whatsappSentAt && (token as any).whatsappErrorClass && (
                                            <span className="px-1.5 py-0.5 bg-rose-100 dark:bg-rose-900/30 text-rose-700 dark:text-rose-400 rounded-full font-bold" title={(token as any).whatsappError}>
                                                Not delivered — {explainDeliveryError((token as any).whatsappErrorClass)}
                                            </span>
                                        )}
                                        {token.deliveryMethod === 'portal_api' && !(token as any).whatsappSentAt && !(token as any).whatsappErrorClass && (
                                            <span className="px-1.5 py-0.5 bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 rounded-full font-bold">Sending…</span>
                                        )}
                                    </div>
                                    {token.accessNote && (
                                        <p className="text-2xs text-slate-400 mt-1 italic truncate">“{token.accessNote}”</p>
                                    )}
                                </div>
                                <button
                                    onClick={() => handleRevoke(token._id, token.visitorName)}
                                    className="ml-2 px-3 py-1.5 bg-rose-50 dark:bg-rose-900/20 text-rose-600 dark:text-rose-400 rounded-lg text-2xs font-bold hover:bg-rose-100 dark:hover:bg-rose-900/40 transition-colors flex-shrink-0"
                                >
                                    Revoke
                                </button>
                            </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* History */}
            {pastTokens && pastTokens.length > 0 && (
                <div className="bg-white dark:bg-zinc-800 rounded-2xl shadow-soft p-5">
                    <div className="flex items-center justify-between gap-3 mb-3">
                        <h3 className="font-bold text-slate-900 dark:text-white text-base">History</h3>
                        <Button
                            size="sm"
                            variant="ghost"
                            onClick={handleClearHistory}
                            loading={clearingHistory}
                            disabled={clearingHistory}
                            title="Clear your pass history view — your estate's security log is unaffected"
                        >
                            Clear history
                        </Button>
                    </div>
                    <div className="space-y-1.5 max-h-64 overflow-y-auto">
                        {pastTokens.slice(0, 20).map((token: any) => {
                            const status = effectiveStatus(token, nowTick);
                            return (
                            <div key={token._id} className="flex items-center justify-between py-2 px-3 rounded-lg hover:bg-slate-50 dark:hover:bg-zinc-900/50 transition-colors">
                                <div className="min-w-0 flex-1">
                                    <span className="text-sm font-medium text-slate-900 dark:text-white">{token.visitorName}</span>
                                    {(token.visitType ?? 'personal') === 'business' && (
                                        <span className="text-3xs ml-1.5 px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 font-bold">Delivery</span>
                                    )}
                                    <span className="text-2xs text-slate-400 ml-2">{new Date(token.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
                                    {(token.checkedInAt || token.checkedOutAt) && (
                                        <span className="text-2xs text-slate-400 ml-2">
                                            {token.checkedInAt ? `in ${new Date(token.checkedInAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : ''}
                                            {token.checkedInAt && token.checkedOutAt ? ' · ' : ''}
                                            {token.checkedOutAt ? `out ${new Date(token.checkedOutAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : ''}
                                        </span>
                                    )}
                                </div>
                                <div className="flex items-center gap-2 flex-shrink-0">
                                    <span className="text-sm font-mono font-bold text-slate-600 dark:text-zinc-300">{token.tokenCode}</span>
                                    <span className={`text-3xs px-2 py-0.5 rounded-full font-bold ${
                                        status === 'used' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400' :
                                        status === 'expired' ? 'bg-slate-100 text-slate-500 dark:bg-zinc-700 dark:text-zinc-400' :
                                        status === 'revoked' ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400' :
                                        'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'
                                    }`}>
                                        {status === 'used' ? 'Used' : status === 'expired' ? 'Expired' : status === 'revoked' ? 'Revoked' : 'Active'}
                                    </span>
                                </div>
                            </div>
                            );
                        })}
                    </div>
                </div>
            )}
        </div>
        {ConfirmDialog}
        </>
    );
};

