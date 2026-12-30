/**
 * DocumentPacketCard — renders an itemised DOCUMENT PACKET in the chat.
 *
 * Task 69: when the user asks for "the documents necessary" for a process,
 * ALOA/ARIA research the process and call `plan_document_packet`. This card
 * presents the plan: the job, the process, what the law requires, and every
 * document in the order it is needed — each with its own purpose, legal
 * basis, and a Draft button.
 *
 * 2026-09-24 (user feedback round 3) — "DRAFT ALL" NOW DRAFTS THEM ALL:
 * the user reported that hitting "Draft all" only opened the first document
 * and left the rest UNDRAFTED — clicking the next one visibly started
 * drafting from scratch. New behaviour:
 *   • Document #1 opens in DraftPro immediately (the user gesture is
 *     consumed by the tab open) and drafts live in the editor.
 *   • Documents #2..n are FULLY DRAFTED IN THE BACKGROUND by the chat
 *     (onPreDraftDoc) with a small worker pool, so opening any of them
 *     later is instant — the editor opens what was drafted.
 *   • Every row shows a live visual cue IN THE CHAT: Queued → Drafting…
 *     (spinner) → Drafted ✓ (ready to open) / Retry (error).
 *   • A progress bar and a "x of y drafted" counter run in the card
 *     header while the packet is being prepared.
 */
import React, { useEffect, useRef, useState } from 'react';
import { DocumentPacket, PacketDraftResult } from '../../utils/documentPacket';
import { clearPacketActivity, packetCounts, publishPacketActivity, type PacketActivityDocument } from '../../utils/packetActivityBridge';
import { Button, Select } from '../ui';
import { ClipboardListIcon, EditIcon, CheckIcon, ChevronDownIcon, ScalesIcon, ArrowPathIcon, ClockIcon, CheckBadgeIcon } from '../../constants';

export type DocStatus = 'idle' | 'opening' | 'queued' | 'drafting' | 'ready' | 'needs_review' | 'opened' | 'error' | 'blocked';

export interface PacketDraftAllSummary {
    total: number;
    ready: number;
    opened: number;
    errors: number;
}

interface DocumentPacketCardProps {
    packet: DocumentPacket;
    /**
     * Prepare (and try to open) one packet document in DraftPro — the
     * single-draft path. Implemented in AloaChat.
     */
    onDraftDoc: (packet: DocumentPacket, docIndex: number) => Promise<PacketDraftResult>;
    /**
     * Background-DRAFT one packet document (no tab): generate the complete
     * document and persist it, so opening it later is instant. Returns
     * 'ready' when the draft is saved (or already existed).
     */
    onPreDraftDoc: (packet: DocumentPacket, docIndex: number) => Promise<PacketDraftResult>;
    /** Fired once when a "Draft all" run finishes — lets the chat toast. */
    onDraftAllComplete?: (summary: PacketDraftAllSummary) => void;
    /**
     * RESOURCE-CONTROL ROUND (2026-12-27):
     * Re-GENERATE a failed background draft (retry-failed-only). Previously
     * the Retry button reused the OPEN path, so a failed background draft
     * could never actually be regenerated. Provided by the chat; when absent
     * the card falls back to the open path.
     */
    onRetryDoc?: (packet: DocumentPacket, docIndex: number) => Promise<PacketDraftResult>;
    /**
     * VEGA multi-document opening: after a run, every READY document opens
     * as its own INTERNAL workspace tab (no browser windows, no navigation
     * away, duplicate-safe by draftKey, error rows never become tabs).
     */
    onOpenReadyDocs?: (packet: DocumentPacket, readyIndexes: number[]) => void | Promise<void>;
    /** Server-backed cancellation: stop pending work, keep completed outputs. */
    onCancelJob?: () => void | Promise<void>;
    /**
     * Statuses the chat derived from persisted drafts (rows that already
     * have content open as "Drafted", never "Draft" — after a reload the
     * card must not pretend nothing was drafted). Only the value at mount
     * time is used.
     */
    initialStatuses?: DocStatus[];
    // ── PROCEDURAL BUNDLE PERSISTENCE (2026-12-24) ──
    /** The persisted bundle id once the packet has been saved to a matter. */
    bundleSavedId?: string | null;
    /** Open the BundleWorkflowPanel for the persisted bundle. */
    onOpenWorkflow?: () => void;
    /**
     * Save-as-bundle affordance: the chat supplies the firm's matters and a
     * persist callback. The bundle is created server-side (firm + matter
     * ownership enforced there); the card only picks the owning matter.
     */
    saveBundle?: {
        matters: Array<{ id: string; title?: string | null; status?: string | null }>;
        onSave: (matterId: string) => Promise<void>;
        busy?: boolean;
        error?: string | null;
    };
}

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const truncate = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/** How many background drafting workers run at once. Two is polite to the
 *  drafting API's rate limits while still finishing a 5-document packet
 *  ~2.5x faster than one-at-a-time. */
const DRAFT_POOL_SIZE = 2;

export const DocumentPacketCard: React.FC<DocumentPacketCardProps> = ({
    packet,
    onDraftDoc,
    onPreDraftDoc,
    onRetryDoc,
    onOpenReadyDocs,
    onCancelJob,
    onDraftAllComplete,
    initialStatuses,
    bundleSavedId,
    onOpenWorkflow,
    saveBundle,
}) => {
    const [statuses, setStatuses] = useState<DocStatus[]>(() => {
        if (initialStatuses && initialStatuses.length === packet.documents.length) {
            return [...initialStatuses];
        }
        return packet.documents.map(() => 'idle');
    });
    const [draftAllBusy, setDraftAllBusy] = useState(false);
    const [cancelRequested, setCancelRequested] = useState(false);
    const cancelRequestedRef = useRef(false);
    const [showProcess, setShowProcess] = useState(false);
    const [showSources, setShowSources] = useState(false);
    const [showBundle, setShowBundle] = useState(false);
    const [showMatterPicker, setShowMatterPicker] = useState(false);
    const [pickedMatterId, setPickedMatterId] = useState('');

    // ─── LIVE-ACTIVITY BRIDGE (2026-12-26) ─────────────────────────────
    // Publish this card's REAL per-document status machine to the Activity
    // Island (utils/packetActivityBridge). The island renders it as the
    // live window into the packet; the card stays the single owner of the
    // drafting state. The snapshot carries only what the island may show:
    // document titles, requirement levels, statuses, honest counts.
    const stableId = `packet:local:${(packet.jobTitle || 'Document Packet').slice(0, 120)}`;
    useEffect(() => {
        const documents: PacketActivityDocument[] = packet.documents.map((doc, i) => ({
            docKey: doc.docKey || `doc-${i}`,
            title: doc.name,
            requirement: doc.requirement ?? 'optional',
            status: statuses[i] ?? 'idle',
        }));
        publishPacketActivity({
            id: stableId,
            title: packet.jobTitle || 'Document packet',
            status: statuses.some((s) => s === 'error') ? 'failed' : 'active',
            documents,
            counts: packetCounts(documents),
            savedBundleId: bundleSavedId ?? null,
            source: 'card',
            onOpenWorkflow,
        });
        return () => clearPacketActivity(stableId);
    }, [stableId, statuses, packet, bundleSavedId, onOpenWorkflow]);

    const setDocStatus = (i: number, status: DocStatus) =>
        setStatuses(prev => prev.map((s, idx) => (idx === i ? status : s)));

    const draftOne = async (i: number): Promise<DocStatus> => {
        if (statuses[i] === 'opening' || statuses[i] === 'drafting' || statuses[i] === 'queued') {
            return statuses[i];
        }
        setDocStatus(i, 'opening');
        try {
            const result = await onDraftDoc(packet, i);
            // FIX (2026-12-27): a 'blocked'/'notice' result previously mapped
            // to 'ready' — the row claimed "Drafted — ready to open" when
            // NOTHING had been drafted. Blocked is its own honest state.
            const finalStatus: DocStatus = result.status === 'error' ? 'error'
                : result.status === 'needs_review' ? 'needs_review'
                : result.status === 'blocked' ? 'blocked'
                : result.status === 'opened' ? 'opened'
                : 'ready';
            setDocStatus(i, finalStatus);
            return finalStatus;
        } catch {
            setDocStatus(i, 'error');
            return 'error';
        }
    };

    /** Retry-failed-only (2026-12-27): a FAILED background draft is
     *  re-GENERATED through the engine (onRetryDoc), never re-opened. Doc #1
     *  (and any doc without a regeneration callback) retries the open path. */
    const retryDoc = async (i: number) => {
        if (statuses[i] === 'opening' || statuses[i] === 'drafting' || statuses[i] === 'queued') return;
        if (onRetryDoc) {
            setDocStatus(i, 'queued');
            try {
                const result = await onRetryDoc(packet, i);
                setDocStatus(i, result.status === 'error' ? 'error'
                    : result.status === 'needs_review' ? 'needs_review'
                    : result.status === 'blocked' ? 'blocked' : 'ready');
            } catch {
                setDocStatus(i, 'error');
            }
            return;
        }
        await draftOne(i);
    };

    const handleCancelJob = async () => {
        cancelRequestedRef.current = true;
        setCancelRequested(true);
        try { await onCancelJob?.(); } catch { /* the server ledger failure must not break the UI */ }
    };

    const draftAll = async () => {
        if (draftAllBusy) return;
        setDraftAllBusy(true);
        cancelRequestedRef.current = false;
        setCancelRequested(false);
        const n = packet.documents.length;
        try {
            // 1. Document #1 opens immediately and drafts live in DraftPro —
            //    the click on "Draft all" is the user gesture window.open
            //    needs; wasting it on background work would get the tab
            //    popup-blocked.
            const firstStatus = await draftOne(0);

            // 2. Everything else is FULLY drafted in the background by the
            //    chat (2026-09-24 fix — previously these were merely
            //    "prepared" and only drafted on open, which is what the
            //    user caught). The GLOBAL engine (utils/packetJobEngine.ts)
            //    enforces the app-wide 2-worker budget, dedupe, the 180s
            //    timeout and cancellation — this local pool is only a
            //    scheduler on top of it.
            const rest: number[] = [];
            for (let i = 1; i < n; i++) rest.push(i);
            for (const i of rest) setDocStatus(i, 'queued');

            // FIX (2026-12-27, multi-tab round): the worker's FINAL status is
            // recorded HERE, synchronously with the work, instead of being
            // read back from `statusesRef` after `await Promise.all(...)`. A
            // ref mirror updated in a useEffect only commits AFTER React
            // flushes — the last completions of a 5-document run could land
            // outside the snapshot, so the freshest document(s) silently
            // missed the "open every ready document as its own VEGA tab"
            // step. The outcome map below is the source of truth for what
            // opens; statusesRef stays only a render-side fallback.
            const outcomeByIndex = new Map<number, DocStatus>([[0, firstStatus]]);

            let cursor = 0;
            const worker = async (): Promise<void> => {
                while (cursor < rest.length) {
                    if (cancelRequestedRef.current) {
                        // Cancellation: queued-not-yet-started docs stop here;
                        // completed outputs are preserved and never deleted.
                        for (let k = cursor; k < rest.length; k++) {
                            const idx = rest[k];
                            setStatuses(prev => prev.map((s, si) => (si === idx && (s === 'queued' || s === 'drafting')) ? 'idle' : s));
                        }
                        return;
                    }
                    const i = rest[cursor++];
                    if (cancelRequestedRef.current) {
                        // FIX (2026-12-27): this doc was already dequeued when
                        // the cancel landed — it used to be skipped WITHOUT a
                        // status write and stayed "queued" in the UI forever.
                        setStatuses(prev => prev.map((s, si) => (si === i && (s === 'queued' || s === 'drafting')) ? 'idle' : s));
                        continue;
                    }
                    setDocStatus(i, 'drafting');
                    try {
                        const result = await onPreDraftDoc(packet, i);
                        const finalStatus: DocStatus = result.status === 'error' ? 'error'
                            : result.status === 'needs_review' ? 'needs_review'
                            : result.status === 'blocked' ? 'blocked' : 'ready';
                        outcomeByIndex.set(i, finalStatus);
                        setDocStatus(i, finalStatus);
                    } catch (err: any) {
                        if (err?.name === 'PacketJobCancelledError') {
                            setStatuses(prev => prev.map((s, si) => (si === i && (s === 'queued' || s === 'drafting')) ? 'idle' : s));
                        } else {
                            outcomeByIndex.set(i, 'error');
                            setDocStatus(i, 'error');
                        }
                    }
                }
            };
            await Promise.all(
                Array.from({ length: Math.min(DRAFT_POOL_SIZE, rest.length) }, () => worker()),
            );

            // 3. VEGA multi-document opening (2026-12-27): every READY
            //    document becomes its own INTERNAL workspace tab via the
            //    chat's opener (openInWorkspaceTab — plain in-app navigation,
            //    no user-gesture constraint, duplicate-safe by draftKey).
            //    Error rows NEVER become tabs (no empty tabs for failures).
            if (onOpenReadyDocs) {
                const readyIndexes = [...outcomeByIndex.entries()]
                    .filter(([, s]) => s === 'ready')
                    .map(([i]) => i)
                    .sort((a, b) => a - b);
                if (readyIndexes.length > 0) {
                    try { await onOpenReadyDocs(packet, readyIndexes); } catch { /* opening is never a drafting failure */ }
                }
            }

            // 4. Report the outcome (chat toasts it).
            if (onDraftAllComplete) {
                setStatuses(prev => {
                    onDraftAllComplete({
                        total: n,
                        ready: prev.filter(s => s === 'ready').length,
                        opened: prev.filter(s => s === 'opened').length,
                        errors: prev.filter(s => s === 'error').length,
                    });
                    return prev;
                });
            }
        } finally {
            setDraftAllBusy(false);
        }
    };

    const n = packet.documents.length;
    const doneCount = statuses.filter(s => s === 'opened' || s === 'ready').length;
    const draftingCount = statuses.filter(s => s === 'drafting' || s === 'queued' || s === 'opening').length;
    const errorCount = statuses.filter(s => s === 'error').length;
    const blockedCount = statuses.filter(s => s === 'blocked').length;
    const progressPct = n > 0 ? Math.round((doneCount / n) * 100) : 0;

    return (
        <div className="mt-2 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden">
            {/* Header */}
            <div className="px-4 sm:px-5 pt-4 pb-3 bg-slate-50 dark:bg-zinc-800/60">
                <div className="text-2xs text-primary-600 dark:text-primary-400 mb-1.5 font-bold uppercase tracking-widest flex items-center gap-1.5">
                    <ClipboardListIcon className="w-2.5 h-2.5" />
                    Document Packet
                    <span className={`ml-auto font-semibold normal-case tracking-normal ${
                        draftingCount > 0
                            ? 'text-primary-600 dark:text-primary-400'
                            : 'text-slate-400 dark:text-zinc-500'
                    }`}>
                        {draftAllBusy || draftingCount > 0
                            ? `${doneCount}/${n} drafted${draftingCount > 0 ? ` · ${draftingCount} in progress` : ''}`
                            : `${doneCount}/${n} prepared`}
                    </span>
                </div>
                <p className="text-sm font-bold text-slate-800 dark:text-zinc-100 leading-snug">{packet.jobTitle}</p>

                {/* MATTER + PARTIES (interaction round B): whose matter this
                    packet serves — shown when the conversation supplied one,
                    never invented. */}
                {packet.matter?.title && (
                    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-3xs">
                        <span className="font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">Matter:</span>
                        <span className="font-bold text-slate-700 dark:text-zinc-200">{packet.matter.title}</span>
                        {packet.matter.matterNumber && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 font-mono">{packet.matter.matterNumber}</span>
                        )}
                        {packet.matter.court && <span className="text-slate-500 dark:text-zinc-400">· {packet.matter.court}</span>}
                        {packet.matter.parties && packet.matter.parties.length > 0 && (
                            <span className="w-full text-slate-500 dark:text-zinc-400">
                                Parties: {packet.matter.parties.map(p => `${p.name}${p.role ? ` (${p.role})` : ''}`).join('; ')}
                            </span>
                        )}
                    </div>
                )}

                {/* OUTSTANDING INFORMATION: facts the lawyer must still supply
                    or confirm — the packet flags them, never fills them. */}
                {packet.outstandingInformation && packet.outstandingInformation.length > 0 && (
                    <div className="mt-2 rounded-lg border border-amber-200 dark:border-amber-900/40 bg-amber-50/60 dark:bg-amber-950/20 px-3 py-2">
                        <p className="text-3xs font-black uppercase tracking-wider text-amber-700 dark:text-amber-400 mb-1">
                            Outstanding information — {packet.outstandingInformation.length} item{packet.outstandingInformation.length > 1 ? 's' : ''} to confirm
                        </p>
                        <ul className="space-y-0.5">
                            {packet.outstandingInformation.map((item, i) => (
                                <li key={i} className="text-3xs text-amber-800/90 dark:text-amber-300/90 leading-relaxed">
                                    <span className="font-bold">{item.label}</span>{item.detail ? ` — ${truncate(item.detail, 160)}` : ''}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                {/* Draft-all progress bar — the at-a-glance cue that the
                    packet is being drafted and how far along it is. */}
                {(draftAllBusy || draftingCount > 0) && (
                    <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200 dark:bg-zinc-700 overflow-hidden" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100}>
                        <div
                            className="h-full rounded-full bg-primary-500 transition-all duration-500 ease-out"
                            style={{ width: `${progressPct}%` }}
                        />
                    </div>
                )}

                {packet.processSummary && (
                    <Button
                        variant="bare"
                        size="sm"
                        onClick={() => setShowProcess(!showProcess)}
                        className="mt-1.5 flex items-center gap-1 text-2xs font-bold text-slate-500 dark:text-zinc-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                    >
                        <ChevronDownIcon className={`w-3 h-3 transition-transform duration-300 ${showProcess ? 'rotate-180' : ''}`} />
                        {showProcess ? 'Hide' : 'The process & what the law requires'}
                    </Button>
                )}
            </div>

            {/* Process + legal requirements (collapsible) */}
            {showProcess && (packet.processSummary || packet.legalRequirements) && (
                <div className="px-4 sm:px-5 pb-3 space-y-2 animate-in slide-in-from-top-1 duration-200">
                    {packet.processSummary && (
                        <div className="p-3 rounded-2xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-100 dark:border-zinc-700/60">
                            <p className="text-2xs font-black uppercase tracking-wider text-slate-400 dark:text-zinc-500 mb-1">The process</p>
                            <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">{packet.processSummary}</p>
                        </div>
                    )}
                    {packet.legalRequirements && (
                        <div className="p-3 rounded-2xl bg-amber-50/70 dark:bg-amber-900/10 border border-amber-100 dark:border-amber-900/30">
                            <p className="text-2xs font-black uppercase tracking-wider text-amber-600 dark:text-amber-400 mb-1 flex items-center gap-1">
                                <ScalesIcon className="w-2.5 h-2.5" /> What the law requires
                            </p>
                            <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">{packet.legalRequirements}</p>
                        </div>
                    )}
                </div>
            )}

            {/* ── BUNDLE OVERVIEW (Procedural Bundle Intelligence) ──────────
                Shown only when the packet was produced/upgraded by the
                deterministic bundle planner: proceeding, court, rule basis
                honesty banner, required/conditional split, the lawyer
                decisions the planner refuses to make, and the information
                gaps. Compact by default — expand for the full picture. */}
            {packet.bundle && (
                <div className="mx-4 sm:mx-5 mb-3 rounded-2xl border border-primary-100 dark:border-primary-900/40 bg-primary-50/40 dark:bg-primary-900/10 overflow-hidden">
                    <div className="px-3 py-2.5">
                        <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-2xs font-black uppercase tracking-wider text-primary-700 dark:text-primary-300">Bundle</span>
                            <span className="text-2xs font-bold text-slate-600 dark:text-zinc-300">{packet.bundle.proceedingLabel}</span>
                            <span className="text-3xs text-slate-400 dark:text-zinc-500">· {packet.bundle.courtLabel}</span>
                        </div>
                        <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                            <span className="px-1.5 py-0.5 rounded-md bg-rose-100 dark:bg-rose-900/30 text-3xs font-black text-rose-700 dark:text-rose-300">{packet.bundle.requiredKeys.length} REQUIRED</span>
                            <span className="px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-900/30 text-3xs font-black text-amber-700 dark:text-amber-300">{packet.bundle.conditionalKeys.length} CONDITIONAL</span>
                            {packet.bundle.optionalKeys.length > 0 && (
                                <span className="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-zinc-700 text-3xs font-black text-slate-600 dark:text-zinc-300">{packet.bundle.optionalKeys.length} OPTIONAL</span>
                            )}
                            <span className={`px-1.5 py-0.5 rounded-md text-3xs font-black ${
                                packet.bundle.certification === 'unverified'
                                    ? 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300'
                                    : 'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300'
                            }`}>
                                {packet.bundle.certification === 'unverified' ? 'RULE BASIS: NOT VERIFIED' : 'RULE BASIS: PARTIALLY VERIFIED'}
                            </span>
                        </div>
                        <p className="mt-1.5 text-3xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                            {packet.bundle.certification === 'unverified'
                                ? `No bundle rule for this court is carried in this repository — every procedural requirement needs counsel's confirmation. Governing instrument (edition): ${packet.bundle.ruleset}.`
                                : `Provisions are instrument-identified with their provenance — counsel confirms each against the current instrument before filing. Governing instrument (edition): ${packet.bundle.ruleset}.`}
                        </p>
                        <Button
                            variant="bare"
                            size="sm"
                            onClick={() => setShowBundle(!showBundle)}
                            className="mt-1 flex items-center gap-1 text-3xs font-bold text-primary-600 dark:text-primary-400 hover:text-primary-700 dark:hover:text-primary-300 transition-colors"
                        >
                            <ChevronDownIcon className={`w-3 h-3 transition-transform duration-300 ${showBundle ? 'rotate-180' : ''}`} />
                            {showBundle ? 'Hide' : 'Show'} filing order, decisions & gaps
                        </Button>

                        {/* ── PERSISTENCE ROW (Procedural Bundle Persistence, 2026-12-24) ──
                            A planned bundle becomes a resumable Convex workflow: either
                            already saved (open the workflow) or save it to a matter — the
                            server enforces firm + matter ownership; the card only picks
                            the owning matter. Never guess the matter. */}
                        {bundleSavedId ? (
                            <div className="mt-2 flex items-center gap-2 flex-wrap">
                                <span className="px-1.5 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-900/30 text-3xs font-black text-emerald-700 dark:text-emerald-300">
                                    SAVED TO MATTER — RESUMABLE
                                </span>
                                {onOpenWorkflow && (
                                    <Button variant="bare" size="sm" onClick={onOpenWorkflow}
                                        className="text-3xs font-black text-primary-600 dark:text-primary-400 hover:underline">
                                        Open bundle workflow (approve · exclude · revisions)
                                    </Button>
                                )}
                            </div>
                        ) : saveBundle && packet.bundle && (
                            <div className="mt-2">
                                {!showMatterPicker ? (
                                    <Button variant="bare" size="sm" onClick={() => setShowMatterPicker(true)}
                                        className="text-3xs font-black text-primary-600 dark:text-primary-400 hover:underline">
                                        Save as procedural bundle to a matter
                                    </Button>
                                ) : (
                                    <div className="mt-1 p-2 rounded-lg bg-white dark:bg-zinc-900/60 border border-slate-100 dark:border-zinc-700/60 space-y-1.5">
                                        <Select
                                            value={pickedMatterId}
                                            onChange={e => setPickedMatterId(e.target.value)}
                                            styleVariant="bare"
                                            className="w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-2 py-1.5 text-2xs text-slate-700 dark:text-zinc-200"
                                        >
                                            <option value="">Select the matter this bundle belongs to…</option>
                                            {(saveBundle.matters || [])
                                                .filter(m => String(m.status || 'Active') !== 'Archived')
                                                .map(m => (
                                                    <option key={m.id} value={m.id}>{m.title || m.id}</option>
                                                ))}
                                        </Select>
                                        {saveBundle.error && (
                                            <p className="text-3xs text-rose-600 dark:text-rose-400 font-bold">{saveBundle.error}</p>
                                        )}
                                        <div className="flex items-center gap-2">
                                            <Button variant="primary" size="sm" disabled={!pickedMatterId || saveBundle.busy}
                                                onClick={async () => {
                                                    await saveBundle.onSave(pickedMatterId);
                                                    setShowMatterPicker(false);
                                                }}>
                                                {saveBundle.busy ? 'Saving…' : 'Save bundle'}
                                            </Button>
                                            <Button variant="bare" size="sm" onClick={() => setShowMatterPicker(false)}
                                                className="text-2xs font-bold text-slate-500">Cancel</Button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                    {showBundle && (
                        <div className="px-3 pb-3 space-y-2 animate-in slide-in-from-top-1 duration-200">
                            <div className="p-2.5 rounded-lg bg-white dark:bg-zinc-900/60 border border-slate-100 dark:border-zinc-700/60">
                                <p className="text-3xs font-black uppercase tracking-wider text-slate-400 dark:text-zinc-500 mb-1">Filing / service order (the registrar's view — documents below are listed in production order)</p>
                                <p className="text-3xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                                    {packet.bundle.filingSequence.map((k, i) => {
                                        const doc = packet.documents.find(d => d.docKey === k);
                                        return <span key={k}>{i > 0 ? '  ' : ''}<span className="font-bold text-primary-600 dark:text-primary-400">{i + 1}.</span> {doc?.name || k}</span>;
                                    })}
                                </p>
                            </div>
                            {packet.bundle.requiresLawyerApproval.length > 0 && (
                                <div className="p-2.5 rounded-lg bg-amber-50/80 dark:bg-amber-900/10 border border-amber-100 dark:border-amber-900/30">
                                    <p className="text-3xs font-black uppercase tracking-wider text-amber-600 dark:text-amber-400 mb-1">Needs your decision — the planner will not make it for you</p>
                                    <ul className="space-y-1">
                                        {packet.bundle.requiresLawyerApproval.map(item => (
                                            <li key={item.key} className="text-3xs text-slate-600 dark:text-zinc-300 leading-relaxed">{item.reason}</li>
                                        ))}
                                    </ul>
                                </div>
                            )}
                            {packet.bundle.missingInformation.length > 0 && (
                                <div className="p-2.5 rounded-lg bg-red-50/70 dark:bg-red-900/10 border border-red-100 dark:border-red-900/30">
                                    <p className="text-3xs font-black uppercase tracking-wider text-red-600 dark:text-red-400 mb-1">Missing information — tell me these before drafting</p>
                                    <ul className="space-y-1">
                                        {packet.bundle.missingInformation.map(m => (
                                            <li key={m.label} className="text-3xs text-slate-600 dark:text-zinc-300 leading-relaxed"><span className="font-bold">{m.label}:</span> {m.detail}</li>
                                        ))}
                                    </ul>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* RECOMMENDED SEQUENCE (ordinary packets — interaction round B):
                the model's order of use/service/filing when the conversation
                or research supports it. Bundle packets keep the planner's
                verified filingSequence instead (rendered above). */}
            {!packet.bundle && packet.recommendedSequence && packet.recommendedSequence.length > 0 && (
                <div className="px-4 sm:px-5 pb-3">
                    <div className="p-3 rounded-2xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-100 dark:border-zinc-700/60">
                        <p className="text-2xs font-black uppercase tracking-wider text-slate-400 dark:text-zinc-500 mb-1.5">Recommended sequence of use</p>
                        <ol className="space-y-1">
                            {packet.recommendedSequence.map((step, i) => (
                                <li key={i} className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed flex gap-2">
                                    <span className="flex-shrink-0 w-4 h-4 rounded-full bg-primary-100 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300 text-3xs font-black flex items-center justify-center mt-0.5">{i + 1}</span>
                                    <span>{step}</span>
                                </li>
                            ))}
                        </ol>
                    </div>
                </div>
            )}

            {/* Document rows */}
            <div className="px-3 sm:px-4 pb-3 space-y-2">
                {packet.documents.map((doc, i) => {
                    const status = statuses[i] ?? 'idle';
                    const busy = status === 'opening' || status === 'drafting' || status === 'queued';
                    return (
                        <div
                            key={`${packet.jobId}-${i}`}
                            className={`p-3 rounded-2xl border transition-all ${
                                status === 'opened'
                                    ? 'bg-emerald-50/60 dark:bg-emerald-900/10 border-emerald-200 dark:border-emerald-900/40'
                                    : status === 'ready'
                                        ? 'bg-emerald-50/40 dark:bg-emerald-900/5 border-emerald-100 dark:border-emerald-900/30'
                                        : status === 'error'
                                            ? 'bg-red-50/60 dark:bg-red-900/10 border-red-200 dark:border-red-900/40'
                                            : busy
                                                ? 'bg-primary-50/50 dark:bg-primary-900/10 border-primary-100 dark:border-primary-900/30'
                                                : 'bg-white dark:bg-zinc-800 border-slate-100 dark:border-zinc-700/60'
                            }`}
                        >
                            <div className="flex items-start gap-3">
                                <div className={`flex-shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-3xs font-black ${
                                    status === 'opened' || status === 'ready'
                                        ? 'bg-emerald-500 text-white'
                                        : status === 'error'
                                            ? 'bg-red-500 text-white'
                                            : busy
                                                ? 'bg-primary-100 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300'
                                                : 'bg-primary-100 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300'
                                }}`}>
                                    {status === 'opened' || status === 'ready' ? <CheckIcon className="w-3 h-3" />
                                        : status === 'error' ? '!'
                                        : busy ? <ArrowPathIcon className="w-3 h-3 animate-spin" />
                                        : i + 1}
                                </div>
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-start gap-1.5">
                                        <p className="text-xs font-bold text-slate-800 dark:text-zinc-100 leading-snug flex-1">{doc.name}</p>
                                        {doc.requirement && (
                                            <span className={`flex-shrink-0 mt-0.5 px-1.5 py-0.5 rounded-md text-3xs font-black ${
                                                doc.requirement === 'required'
                                                    ? 'bg-rose-100 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300'
                                                    : doc.requirement === 'conditional'
                                                        ? 'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300'
                                                        : 'bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300'
                                            }`}>
                                                {doc.requirement === 'required' ? 'REQUIRED' : doc.requirement === 'conditional' ? 'CONDITIONAL' : 'OPTIONAL'}
                                            </span>
                                        )}
                                    </div>
                                    {doc.purpose && (
                                        <p className="mt-0.5 text-3xs text-slate-500 dark:text-zinc-400 leading-relaxed">{truncate(doc.purpose, 180)}</p>
                                    )}
                                    {doc.legalBasis && (
                                        <p className="mt-1 text-3xs text-primary-600 dark:text-primary-400/90 font-medium italic leading-snug">
                                            {truncate(doc.legalBasis, 140)}
                                        </p>
                                    )}
                                    {doc.dependsOn && doc.dependsOn.length > 0 && (
                                        <p className="mt-1 text-3xs text-slate-500 dark:text-zinc-400 leading-snug">
                                            <span className="font-bold uppercase tracking-wide">Prepared after:</span>{' '}
                                            {doc.dependsOn.map(d => truncate(d, 60)).join(' · ')}
                                        </p>
                                    )}
                                    {status === 'ready' && (
                                        <p className="mt-1 text-3xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                                            <CheckBadgeIcon className="w-3 h-3" /> Drafted — ready to open
                                        </p>
                                    )}
                                    {status === 'blocked' && (
                                        <p className="mt-1 text-3xs font-bold text-amber-600 dark:text-amber-400">DraftPro could not open — tap Open to try again.</p>
                                    )}
                                    {status === 'error' && (
                                        <p className="mt-1 text-3xs font-bold text-red-500 dark:text-red-400">Couldn't draft this one — tap Retry. The other documents are unaffected.</p>
                                    )}
                                </div>
                                <Button
                                    variant="bare"
                                    size="sm"
                                    onClick={() => (status === 'error' ? retryDoc(i) : draftOne(i))}
                                    disabled={busy}
                                    className={`flex-shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-3xs font-bold transition-all active:scale-95 ${
                                        status === 'opening'
                                            ? 'bg-slate-100 dark:bg-zinc-700 text-slate-400 cursor-wait'
                                            : status === 'queued'
                                                ? 'bg-slate-100 dark:bg-zinc-700 text-slate-400'
                                                : status === 'drafting'
                                                    ? 'bg-primary-100 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300'
                                                    : status === 'opened'
                                                        ? 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-200 dark:hover:bg-emerald-900/50'
                                                        : status === 'ready'
                                                            ? 'bg-emerald-500 hover:bg-emerald-600 text-white shadow-sm'
                                                            : status === 'error'
                                                                ? 'bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50'
                                                                : status === 'blocked'
                                                                    ? 'bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 hover:bg-amber-200 dark:hover:bg-amber-900/50'
                                                                    : 'bg-primary-600 hover:bg-primary-700 text-white shadow-sm'
                                    }`}
                                    title={
                                        status === 'opening' ? 'Opening DraftPro…'
                                            : status === 'queued' ? 'Queued — starts drafting in a moment'
                                            : status === 'drafting' ? 'ALOA is drafting this document now'
                                            : status === 'opened' ? 'Draft is open in DraftPro — click to reopen'
                                            : status === 'ready' ? 'Drafted — click to open it in DraftPro'
                                            : status === 'error' ? 'Drafting failed — click to regenerate ONLY this document'
                                            : status === 'blocked' ? 'The editor could not open — click to try again'
                                            : `Draft the ${doc.name}`
                                    }
                                >
                                    {status === 'opening' || status === 'drafting'
                                        ? <ArrowPathIcon className="w-3 h-3 animate-spin" />
                                        : status === 'queued'
                                            ? <ClockIcon className="w-3 h-3" />
                                            : status === 'opened' || status === 'ready'
                                                ? <CheckIcon className="w-3 h-3" />
                                                : status === 'error'
                                                    ? <ArrowPathIcon className="w-3 h-3" />
                                                    : <EditIcon className="w-3 h-3" />}
                                    {status === 'opening' ? 'Opening…'
                                        : status === 'idle' ? 'Draft'
                                        : status === 'queued' ? 'Queued'
                                        : status === 'drafting' ? 'Drafting…'
                                        : status === 'opened' ? 'Open again'
                                        : status === 'ready' ? 'Open Draft'
                                        : status === 'blocked' ? 'Open'
                                        : 'Retry'}
                                </Button>
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Footer: Draft all + Cancel + sources */}
            <div className="px-4 sm:px-5 py-3 border-t border-slate-100 dark:border-zinc-700/60 bg-slate-50/50 dark:bg-zinc-900/40">
                <div className="flex gap-2">
                    <Button
                        variant="bare"
                        size="md"
                        fullWidth
                        onClick={draftAll}
                        disabled={draftAllBusy || n === 0}
                        className="w-full flex items-center justify-center gap-2 px-6 py-3 rounded-2xl text-sm font-bold bg-primary-600 hover:bg-primary-700 text-white shadow-lg shadow-primary-200/50 dark:shadow-primary-900/20 transition-all transform active:scale-95 disabled:opacity-60"
                    >
                        {draftAllBusy
                            ? <ArrowPathIcon className="w-4 h-4 animate-spin" />
                            : <ClipboardListIcon className="w-4 h-4" />}
                        {draftAllBusy
                            ? `Drafting your packet — ${doneCount} of ${n} done…`
                            : `Draft all ${n} document${n > 1 ? 's' : ''}`}
                    </Button>
                    {draftAllBusy && (
                        <Button
                            variant="bare"
                            size="md"
                            onClick={handleCancelJob}
                            className="flex-shrink-0 flex items-center justify-center gap-1.5 px-4 py-3 rounded-2xl text-sm font-bold bg-slate-200 dark:bg-zinc-700 hover:bg-slate-300 dark:hover:bg-zinc-600 text-slate-700 dark:text-zinc-200 transition-all active:scale-95"
                            title="Stop the pending documents. Documents already drafted are kept."
                        >
                            {cancelRequested ? 'Stopping…' : 'Cancel'}
                        </Button>
                    )}
                </div>
                <p className="mt-2 text-center text-3xs text-slate-400 dark:text-zinc-500 leading-relaxed px-2">
                    {draftAllBusy || draftingCount > 0
                        ? `The first document is open in DraftPro; the rest are being drafted now — each row shows ✓ the moment its draft is ready.`
                        : cap(n <= 1
                            ? 'The draft opens in DraftPro in its own tab.'
                            : 'The first document opens in DraftPro; the rest are drafted in the background so they open instantly — watch each row for the ✓.')}
                </p>

                {packet.sources && packet.sources.length > 0 && (
                    <div className="mt-2">
                        <Button
                            variant="bare"
                            size="sm"
                            fullWidth
                            onClick={() => setShowSources(!showSources)}
                            className="w-full flex items-center justify-center gap-1 text-3xs font-bold text-slate-400 dark:text-zinc-500 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                        >
                            <ChevronDownIcon className={`w-3 h-3 transition-transform duration-300 ${showSources ? 'rotate-180' : ''}`} />
                            {showSources ? 'Hide' : 'Show'} research sources ({packet.sources.length})
                        </Button>
                        {showSources && (
                            <ul className="mt-2 space-y-1 animate-in slide-in-from-top-1 duration-200">
                                {packet.sources.map((s, i) => (
                                    <li key={i} className="text-3xs text-slate-500 dark:text-zinc-400 leading-relaxed flex gap-1.5">
                                        <span className="text-primary-400 font-bold">[{i + 1}]</span>
                                        <span className="min-w-0">
                                            {s.url ? (
                                                <a href={s.url} target="_blank" rel="noreferrer" className="hover:text-primary-600 underline decoration-dotted underline-offset-2 break-words">
                                                    {truncate(s.text, 160)}
                                                </a>
                                            ) : (
                                                truncate(s.text, 160)
                                            )}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};
