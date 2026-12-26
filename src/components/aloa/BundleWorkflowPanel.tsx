/**
 * BundleWorkflowPanel — the WORKING surface of a persisted procedural bundle
 * (PracticePro VEGA, Procedural Bundle Persistence round, 2026-12-24).
 *
 * DocumentPacketCard is the compact overview in the chat; THIS panel is the
 * lawyer's workspace for one persisted bundle: per-document review actions
 * (approve / exclude / request revision / reopen / reinstate), the
 * completion snapshot (total, required, conditional, generated, awaiting
 * review, approved, excluded, needs revision, outstanding mandatory), the
 * stored bundle QC with its honest staleness banner, exclusion reasons with
 * their recorded justification, and who approved what and when. Every
 * action is a Convex mutation (convex/proceduralBundles.ts) — the panel
 * never holds decision state of its own; it renders the server's state and
 * reports the server's refusals verbatim.
 *
 * It sits INSIDE the existing ALOA/DraftPro chat experience (same ui
 * primitives, same ribbon conventions) — no second drafting interface.
 */
import React, { useEffect, useState } from 'react';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
// SEQUENTIAL WORKFLOW + DIARY (legal-workflow round 2026-12-26): the pure
// packetSchedule engine derives the milestone schedule (date modes, legal
// basis, confirmation gating) and the traceable diary payloads; the section
// below renders it and writes confirmed milestones into the events table.
import { PacketScheduleSection } from './PacketScheduleSection';
import { buildBundleSchedule, recalculateSchedule, type PacketSchedule, type RecalculationNotice } from '../../legal/packetScheduleBridge';
import { clearPacketActivity, packetCounts, publishPacketActivity, type PacketActivityDocument } from '../../utils/packetActivityBridge';
import { Button, Textarea } from '../ui';
import {
    ClipboardListIcon, CheckIcon, ChevronDownIcon, ArrowPathIcon, ScalesIcon, XIcon,
} from '../../constants';

interface PanelDoc {
    docKey: string;
    documentType: string | null;
    title: string | null;
    productionPosition: number | null;
    filingPosition: number | null;
    requirement: 'required' | 'conditional' | 'optional';
    condition: string | null;
    dependsOn: string[];
    status: string;
    generationStatus: string;
    version: number;
    documentId: string | null;
    approvedBy: string | null;
    approvedAt: number | null;
    excludedBy: string | null;
    excludedAt: number | null;
    exclusionReason: string | null;
    overrideJustification: string | null;
    revisionHistory: Array<{ at: number; by: string; action: string; note?: string | null }>;
}

interface PanelData {
    bundle: {
        bundleId: string;
        matterId: string;
        title: string | null;
        legalObjective: string;
        proceedingType: string;
        courtLabel: string | null;
        ruleset: string | null;
        status: string;
        completion: {
            complete: boolean;
            missingRequired: string[];
            requiredExcluded: Array<{ key: string; justification: string; by: string; at: number }>;
            outstandingConditional: string[];
            counts: {
                total: number; required: number; conditional: number; optional: number;
                generated: number; awaitingReview: number; approved: number; excluded: number;
                needsRevision: number; outstandingMandatory: number;
            };
        } | null;
        qc: { score: number; passed: boolean; readyForLawyerReview: boolean; failedCritical: number; summary: string } | null;
        qcVersion: number;
        qcStale: boolean;
        createdByName: string | null;
        createdAt: number;
        updatedAt: number;
    };
    documents: PanelDoc[];
    nextGeneratable: string[];
    qcStaleNow: boolean;
}

const STATUS_CHIP: Record<string, { label: string; cls: string }> = {
    pending_generation: { label: 'PENDING GENERATION', cls: 'bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300' },
    generating: { label: 'GENERATING…', cls: 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300' },
    generated: { label: 'GENERATED', cls: 'bg-sky-100 dark:bg-sky-900/30 text-sky-700 dark:text-sky-300' },
    awaiting_review: { label: 'AWAITING REVIEW', cls: 'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300' },
    approved: { label: 'APPROVED', cls: 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300' },
    excluded: { label: 'EXCLUDED', cls: 'bg-rose-100 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300' },
    needs_revision: { label: 'NEEDS REVISION', cls: 'bg-orange-100 dark:bg-orange-900/30 text-orange-700 dark:text-orange-300' },
};

const REQUIREMENT_CHIP: Record<string, string> = {
    required: 'bg-rose-50 dark:bg-rose-900/20 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800',
    conditional: 'bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800',
    optional: 'bg-slate-50 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 border border-slate-200 dark:border-zinc-700',
};

const fmtWhen = (ts: number | null | undefined) =>
    ts ? new Date(ts).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

export const BundleWorkflowPanel: React.FC<{
    bundleId: string;
    sessionToken?: string;
    userEmail?: string;
    onClose?: () => void;
    onSelectBundle?: (bundleId: string) => void;
}> = ({ bundleId, sessionToken, userEmail, onClose, onSelectBundle }) => {
    const data = useQuery((api as any).proceduralBundles.getBundle as any,
        sessionToken ? ({ sessionToken, userEmail, bundleId } as any) : ('skip' as any)) as PanelData | undefined;
    const matterBundles = useQuery<any>((api as any).proceduralBundles.listBundlesForMatter as any,
        sessionToken && data?.bundle?.matterId
            ? ({ sessionToken, userEmail, matterId: data.bundle.matterId, limit: 20 } as any)
            : ('skip' as any));

    // ─── LIVE-ACTIVITY BRIDGE (2026-12-26) ─────────────────────────────
    // Publish the SERVER-CONFIRMED manifest to the Activity Island while
    // this panel is mounted. The getBundle subscription is authoritative —
    // the island's packet view (manifest, requirement levels, production
    // vs filing positions, review state, QC staleness) mirrors exactly
    // what the server reports, never local guesses.
    const packetId = `packet:${bundleId}`;
    useEffect(() => {
        if (!data) return;
        const documents: PacketActivityDocument[] = data.documents.map((doc) => ({
            docKey: doc.docKey,
            title: doc.title || doc.documentType || doc.docKey,
            requirement: doc.requirement,
            status: doc.status,
            productionPosition: doc.productionPosition ?? undefined,
            filingPosition: doc.filingPosition ?? undefined,
        }));
        const complete = data.bundle.completion?.complete === true;
        publishPacketActivity({
            id: packetId,
            title: data.bundle.title || data.bundle.legalObjective || 'Litigation packet',
            status: complete ? 'completed' : 'active',
            documents,
            counts: packetCounts(documents),
            savedBundleId: bundleId,
            qcStale: data.qcStaleNow,
            source: 'workflow',
        });
        return () => clearPacketActivity(packetId);
    }, [packetId, data]);

    const approve = useMutation((api as any).proceduralBundles.approveDocument as any);
    const exclude = useMutation((api as any).proceduralBundles.excludeDocument as any);
    const revise = useMutation((api as any).proceduralBundles.requestRevision as any);
    const reopen = useMutation((api as any).proceduralBundles.reopenDocument as any);
    const refresh = useMutation((api as any).proceduralBundles.refreshBundle as any);

    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [showHistory, setShowHistory] = useState<string | null>(null);
    const [excludeFor, setExcludeFor] = useState<PanelDoc | null>(null);
    const [excludeReason, setExcludeReason] = useState('');
    const [reviseFor, setReviseFor] = useState<PanelDoc | null>(null);
    const [reviseNote, setReviseNote] = useState('');
    // ── Sequential workflow + diary (legal-workflow round) ─────────────────
    const [scheduleNotices, setScheduleNotices] = useState<RecalculationNotice[]>([]);
    const [schedule, setSchedule] = useState<PacketSchedule | null>(null);
    const recalcSchedule = recalculateSchedule;
    useEffect(() => {
        if (!data) { setSchedule(null); return; }
        setSchedule(buildBundleSchedule(
            {
                bundleId: data.bundle.bundleId,
                matterId: data.bundle.matterId,
                title: data.bundle.title,
                filingSequence: [...data.documents]
                    .filter((d) => d.filingPosition != null)
                    .sort((a, b) => (a.filingPosition ?? 0) - (b.filingPosition ?? 0))
                    .map((d) => d.docKey),
            },
            data.documents.map((d) => ({
                docKey: d.docKey,
                title: d.title,
                requirement: d.requirement,
                status: d.status,
                dependsOn: d.dependsOn,
            })),
        ));
    }, [data]);

    const run = async (key: string, fn: () => Promise<unknown>) => {
        if (busy) return;
        setBusy(key); setError(null);
        try { await fn(); } catch (e: any) { setError(String(e?.message || e || 'The action was refused.')); }
        finally { setBusy(null); }
    };

    if (!sessionToken) return null;
    if (data === undefined) {
        return (
            <div className="mt-3 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 text-xs text-slate-500 dark:text-zinc-400">
                Loading bundle workflow…
            </div>
        );
    }
    if (data === null) {
        return (
            <div className="mt-3 rounded-2xl border border-rose-200 dark:border-rose-900/40 bg-rose-50/60 dark:bg-rose-900/10 p-4 text-xs text-rose-700 dark:text-rose-300">
                This bundle could not be loaded — it may belong to another matter or firm, or no longer exist.
            </div>
        );
    }

    const { bundle, documents } = data;
    const completion = bundle.completion;
    const qcStale = data.qcStaleNow;
    const titleOf = (key: string) => documents.find(d => d.docKey === key)?.title || key;

    return (
        <div className="mt-3 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden" data-testid="bundle-workflow-panel">
            {/* ── Header ─────────────────────────────────────────────── */}
            <div className="px-4 py-3 bg-slate-50 dark:bg-zinc-800/60">
                <div className="flex items-center gap-2 flex-wrap">
                    <ClipboardListIcon className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" />
                    <span className="text-xs font-black text-slate-800 dark:text-zinc-100">Procedural bundle workflow</span>
                    <span className={`px-1.5 py-0.5 rounded-md text-2xs font-black ${
                        bundle.status === 'completed'
                            ? 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300'
                            : 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300'
                    }`}>
                        {bundle.status === 'completed' ? 'COMPLETE' : 'IN PROGRESS'}
                    </span>
                    {onClose && (
                        <Button variant="bare" onClick={onClose} className="ml-auto text-slate-400 hover:text-slate-600 dark:hover:text-zinc-300" aria-label="Close bundle workflow">
                            <XIcon className="w-3.5 h-3.5" />
                        </Button>
                    )}
                </div>
                <p className="mt-1 text-2xs text-slate-500 dark:text-zinc-400">
                    {bundle.proceedingType} · {bundle.courtLabel} · {bundle.ruleset} — saved by {bundle.createdByName} {fmtWhen(bundle.createdAt)}. Resumable anytime; every decision below is recorded on the server.
                </p>
                {completion && (
                    <div className="mt-2 flex items-center gap-1.5 flex-wrap text-2xs font-bold">
                        <span className="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300">{completion.counts.total} docs</span>
                        <span className="px-1.5 py-0.5 rounded-md bg-rose-100 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300">{completion.counts.required} required</span>
                        <span className="px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300">{completion.counts.conditional} conditional</span>
                        <span className="px-1.5 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300">{completion.counts.approved} approved</span>
                        {completion.counts.awaitingReview > 0 && <span className="px-1.5 py-0.5 rounded-md bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-300">{completion.counts.awaitingReview} awaiting review</span>}
                        {completion.counts.needsRevision > 0 && <span className="px-1.5 py-0.5 rounded-md bg-orange-100 dark:bg-orange-900/30 text-orange-700 dark:text-orange-300">{completion.counts.needsRevision} needs revision</span>}
                        {completion.counts.excluded > 0 && <span className="px-1.5 py-0.5 rounded-md bg-rose-50 dark:bg-rose-900/20 text-rose-700 dark:text-rose-300">{completion.counts.excluded} excluded</span>}
                        <Button variant="bare" size="sm" onClick={() => run('refresh', () => refresh({ sessionToken, userEmail, bundleId }))}
                            className="ml-auto flex items-center gap-1 text-2xs font-bold text-primary-600 dark:text-primary-400">
                            <ArrowPathIcon className={`w-3 h-3 ${busy === 'refresh' ? 'animate-spin' : ''}`} /> Refresh &amp; re-run review
                        </Button>
                    </div>
                )}
            </div>

            {/* ── Sequential workflow + diary schedule (legal-workflow round) ──
                Derived from the bundle's own documents + filing sequence; the
                service/notice milestones advance ONLY on confirmed events and
                every confirmed milestone lands in the diary with its legal
                basis, trigger and dependencies. */}
            {schedule && (
                <div className="mx-4 mt-3 rounded-2xl border border-slate-100 dark:border-zinc-700/60 bg-slate-50/40 dark:bg-zinc-900/40">
                    <p className="px-3 pt-2.5 text-2xs font-black uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                        Workflow &amp; diary schedule
                    </p>
                    <PacketScheduleSection
                        schedule={schedule}
                        docs={data.documents.map((d) => ({ docKey: d.docKey, status: d.status, required: d.requirement === 'required' }))}
                        firmId={'' /* the events writer stamps the authenticated firm */}
                        sessionToken={sessionToken}
                        userEmail={userEmail}
                        matterId={bundle.matterId || null}
                        matterTitle={bundle.title}
                        recalculationNotices={scheduleNotices}
                        onDiaryWritten={(milestoneId) => {
                            // A trigger was CONFIRMED: recalculate every downstream
                            // proposed date and surface what moved (counsel is
                            // notified; confirmed history is preserved by the engine).
                            setSchedule((prev: PacketSchedule | null) => {
                                if (!prev) return prev;
                                const result = recalcSchedule(prev, { changedTriggerMilestoneId: milestoneId });
                                setScheduleNotices(result.notices);
                                return result.schedule;
                            });
                        }}
                    />
                </div>
            )}

            {/* ── Honest gates ───────────────────────────────────────── */}
            {completion && completion.counts.outstandingMandatory > 0 && (
                <div className="mx-4 mt-3 p-2.5 rounded-lg bg-rose-50 dark:bg-rose-900/10 border border-rose-100 dark:border-rose-900/30">
                    <p className="text-2xs font-black uppercase tracking-wider text-rose-700 dark:text-rose-300">
                        {completion.counts.outstandingMandatory} mandatory document{completion.counts.outstandingMandatory === 1 ? '' : 's'} outstanding — the bundle is NOT complete
                    </p>
                    <p className="mt-1 text-2xs text-slate-600 dark:text-zinc-300">
                        {completion.missingRequired.map(k => titleOf(k)).join(' · ')}
                        {completion.requiredExcluded.length > 0 && (
                            <> — required documents carrying a recorded exclusion override stay outstanding: {completion.requiredExcluded.map(r => r.key).join(', ')}.</>
                        )}
                    </p>
                </div>
            )}
            {completion && completion.complete && completion.counts.outstandingMandatory === 0 && (
                <div className="mx-4 mt-3 p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-900/10 border border-emerald-100 dark:border-emerald-900/30 text-2xs text-emerald-700 dark:text-emerald-300 font-bold">
                    Every required document is approved — the bundle is complete. Filing order (registrar's view) and production order remain two different lists; the card in the chat shows the filing order.
                </div>
            )}
            {bundle.qc && (
                <div className={`mx-4 mt-2 p-2.5 rounded-lg border ${qcStale
                    ? 'bg-amber-50 dark:bg-amber-900/10 border-amber-100 dark:border-amber-900/30'
                    : bundle.qc.readyForLawyerReview
                        ? 'bg-emerald-50 dark:bg-emerald-900/10 border-emerald-100 dark:border-emerald-900/30'
                        : 'bg-rose-50 dark:bg-rose-900/10 border-rose-100 dark:border-rose-900/30'}`}>
                    <p className="text-2xs font-black uppercase tracking-wider flex items-center gap-1.5">
                        <ScalesIcon className="w-2.5 h-2.5" />
                        {qcStale
                            ? 'Bundle review pending re-run — a document changed after the last review'
                            : bundle.qc.readyForLawyerReview
                                ? `Bundle review passed (score ${bundle.qc.score})`
                                : `Bundle review found ${bundle.qc.failedCritical} critical issue${bundle.qc.failedCritical === 1 ? '' : 's'} (score ${bundle.qc.score})`}
                    </p>
                    <p className="mt-1 text-2xs text-slate-600 dark:text-zinc-300">{bundle.qc.summary}</p>
                </div>
            )}
            {error && (
                <div className="mx-4 mt-2 p-2.5 rounded-lg bg-rose-50 dark:bg-rose-900/10 border border-rose-200 dark:border-rose-900/40 text-2xs text-rose-700 dark:text-rose-300">
                    {error}
                </div>
            )}

            {/* ── Document rows (production order) ───────────────────── */}
            <div className="px-4 pb-3 mt-2 divide-y divide-slate-100 dark:divide-zinc-800">
                {documents.map(doc => {
                    const chip = STATUS_CHIP[doc.status] || STATUS_CHIP.pending_generation;
                    const canDecide = doc.status === 'generated' || doc.status === 'awaiting_review';
                    return (
                        <div key={doc.docKey} className="py-3" data-testid={`bundle-doc-${doc.docKey}`}>
                            <div className="flex items-start gap-2 flex-wrap">
                                <span className="text-2xs font-black text-slate-400 dark:text-zinc-500 w-4">{doc.productionPosition ?? '·'}</span>
                                <span className="text-xs font-bold text-slate-800 dark:text-zinc-100 flex-1">{doc.title || doc.docKey}</span>
                                <span className={`px-1.5 py-0.5 rounded-md text-3xs font-black uppercase ${chip.cls}`}>{chip.label}</span>
                                <span className={`px-1.5 py-0.5 rounded text-3xs font-black uppercase ${REQUIREMENT_CHIP[doc.requirement]}`}>{doc.requirement}</span>
                            </div>
                            {doc.condition && (
                                <p className="mt-1 ml-6 text-2xs text-slate-500 dark:text-zinc-400">Applies when: {doc.condition}</p>
                            )}
                            {doc.dependsOn.length > 0 && (
                                <p className="mt-0.5 ml-6 text-2xs text-slate-400 dark:text-zinc-500">Depends on: {doc.dependsOn.map(titleOf).join(', ')}</p>
                            )}

                            {/* Recorded decisions — always visible */}
                            {doc.status === 'approved' && doc.approvedBy && (
                                <p className="mt-1 ml-6 text-2xs text-emerald-700 dark:text-emerald-300 font-bold">
                                    Approved by {doc.approvedBy} · {fmtWhen(doc.approvedAt)}
                                </p>
                            )}
                            {doc.status === 'excluded' && (
                                <p className="mt-1 ml-6 text-2xs text-rose-700 dark:text-rose-300">
                                    Excluded by {doc.excludedBy} · {fmtWhen(doc.excludedAt)} — reason: {doc.exclusionReason}
                                    {doc.overrideJustification && (
                                        <span className="block mt-0.5 font-bold">Required-document override of record: {doc.overrideJustification}</span>
                                    )}
                                </p>
                            )}
                            {doc.status === 'needs_revision' && doc.revisionHistory.length > 0 && (
                                <p className="mt-1 ml-6 text-2xs text-orange-700 dark:text-orange-300">
                                    Last revision request: {doc.revisionHistory[doc.revisionHistory.length - 1]?.note}
                                </p>
                            )}

                            {/* Actions */}
                            <div className="mt-2 ml-6 flex items-center gap-1.5 flex-wrap">
                                {canDecide && (
                                    <>
                                        <Button variant="bare" size="sm" disabled={!!busy}
                                            onClick={() => run(`approve:${doc.docKey}`, () => approve({ sessionToken, userEmail, bundleId, docKey: doc.docKey }))}
                                            className="text-2xs font-black text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                                            <CheckIcon className="w-3 h-3" /> Approve
                                        </Button>
                                        <Button variant="bare" size="sm" disabled={!!busy}
                                            onClick={() => { setReviseFor(doc); setReviseNote(''); }}
                                            className="text-2xs font-black text-orange-700 dark:text-orange-300">
                                            Request revision
                                        </Button>
                                        <Button variant="bare" size="sm" disabled={!!busy}
                                            onClick={() => { setExcludeFor(doc); setExcludeReason(''); }}
                                            className="text-2xs font-black text-rose-700 dark:text-rose-300">
                                            Exclude
                                        </Button>
                                    </>
                                )}
                                {doc.status === 'approved' && (
                                    <Button variant="bare" size="sm" disabled={!!busy}
                                        onClick={() => run(`reopen:${doc.docKey}`, () => reopen({ sessionToken, userEmail, bundleId, docKey: doc.docKey, reason: 'Lawyer reopened for review' }))}
                                        className="text-2xs font-black text-slate-600 dark:text-zinc-300">
                                        Reopen
                                    </Button>
                                )}
                                {doc.status === 'excluded' && (
                                    <Button variant="bare" size="sm" disabled={!!busy}
                                        onClick={() => { setReviseFor(doc); setReviseNote(''); }}
                                        className="text-2xs font-black text-slate-600 dark:text-zinc-300">
                                        Reinstate (via revision request)
                                    </Button>
                                )}
                                {doc.revisionHistory.length > 0 && (
                                    <Button variant="bare" size="sm"
                                        onClick={() => setShowHistory(showHistory === doc.docKey ? null : doc.docKey)}
                                        className="text-2xs font-bold text-slate-400 dark:text-zinc-500 flex items-center gap-1">
                                        <ChevronDownIcon className={`w-2.5 h-2.5 transition-transform ${showHistory === doc.docKey ? 'rotate-180' : ''}`} />
                                        History ({doc.revisionHistory.length})
                                    </Button>
                                )}
                            </div>
                            {showHistory === doc.docKey && (
                                <ul className="mt-1.5 ml-6 space-y-0.5">
                                    {doc.revisionHistory.map((h, i) => (
                                        <li key={i} className="text-2xs text-slate-500 dark:text-zinc-400">
                                            {fmtWhen(h.at)} — {h.action.replace(/_/g, ' ')} by {h.by}{h.note ? `: ${h.note}` : ''}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    );
                })}
            </div>

            {/* ── Saved bundles on this matter (resume / reopen) ─────── */}
            {onSelectBundle && matterBundles?.bundles?.length > 1 && (
                <div className="px-4 pb-4">
                    <p className="text-2xs font-black uppercase tracking-wider text-slate-400 dark:text-zinc-500 mb-1.5">Saved bundles on this matter — resume any of them</p>
                    <div className="flex items-center gap-1.5 flex-wrap">
                        {matterBundles.bundles.map((b: any) => (
                            <Button key={b.bundleId} variant="bare" onClick={() => onSelectBundle(b.bundleId)}
                                className={`px-2 py-1 rounded-lg text-2xs font-bold border transition-colors ${
                                    b.bundleId === bundleId
                                        ? 'border-primary-300 dark:border-primary-700 bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-300'
                                        : 'border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:border-primary-300'
                                }`}>
                                {b.proceedingType} · {b.status === 'completed' ? 'complete' : 'in progress'} · {fmtWhen(b.updatedAt)}
                            </Button>
                        ))}
                    </div>
                </div>
            )}

            {/* ── Exclude prompt ─────────────────────────────────────── */}
            {excludeFor && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-label="Exclude bundle document">
                    <div className="w-full max-w-md rounded-2xl bg-white dark:bg-zinc-900 p-4 border border-slate-200 dark:border-zinc-700">
                        <p className="text-sm font-black text-slate-800 dark:text-zinc-100">Exclude “{excludeFor.title || excludeFor.docKey}”</p>
                        {excludeFor.requirement === 'required' ? (
                            <p className="mt-2 text-2xs text-rose-700 dark:text-rose-300 font-bold">
                                This document is REQUIRED. The procedural architecture carries no default lawful exception —
                                an exclusion needs a substantive justification (at least 40 characters) and the bundle will
                                stay honestly incomplete: the excluded required document is reported as outstanding, never as satisfied.
                            </p>
                        ) : (
                            <p className="mt-2 text-2xs text-slate-500 dark:text-zinc-400">
                                A conditional document is excluded with a stated reason — the reason is recorded and shown to
                                whoever resumes this bundle.
                            </p>
                        )}
                        <Textarea value={excludeReason} onChange={e => setExcludeReason(e.target.value)} rows={3}
                            placeholder={excludeFor.requirement === 'required' ? "Counsel's reasoned basis for the override…" : 'Why this document does not apply…'}
                            styleVariant="bare" containerClassName="mt-2"
                            textareaClassName="w-full rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 p-2 text-xs text-slate-700 dark:text-zinc-200" />
                        <div className="mt-3 flex items-center gap-2 justify-end">
                            <Button variant="bare" size="sm" onClick={() => setExcludeFor(null)} className="text-xs font-bold text-slate-500">Cancel</Button>
                            <Button variant="primary" size="sm" disabled={!!busy || !excludeReason.trim()}
                                onClick={() => run(`exclude:${excludeFor.docKey}`, async () => {
                                    await exclude({
                                        sessionToken, userEmail, bundleId, docKey: excludeFor.docKey,
                                        reason: excludeReason.trim(),
                                        ...(excludeFor.requirement === 'required' ? { overrideJustification: excludeReason.trim() } : {}),
                                    });
                                    setExcludeFor(null);
                                })}>
                                {excludeFor.requirement === 'required' ? 'Record override exclusion' : 'Record exclusion'}
                            </Button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── Revision prompt ────────────────────────────────────── */}
            {reviseFor && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-label="Request revision">
                    <div className="w-full max-w-md rounded-2xl bg-white dark:bg-zinc-900 p-4 border border-slate-200 dark:border-zinc-700">
                        <p className="text-sm font-black text-slate-800 dark:text-zinc-100">
                            {reviseFor.status === 'excluded' ? 'Reinstate' : 'Request revision for'} “{reviseFor.title || reviseFor.docKey}”
                        </p>
                        <p className="mt-1 text-2xs text-slate-500 dark:text-zinc-400">Say WHAT to revise — the note becomes the revision history the next drafter reads. Any stored bundle-review result is marked pending re-run until the next refresh.</p>
                        <Textarea value={reviseNote} onChange={e => setReviseNote(e.target.value)} rows={3}
                            placeholder="e.g. the affidavit's paragraph 4 contradicts the chronology — redraft against the shared facts…"
                            styleVariant="bare" containerClassName="mt-2"
                            textareaClassName="w-full rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 p-2 text-xs text-slate-700 dark:text-zinc-200" />
                        <div className="mt-3 flex items-center gap-2 justify-end">
                            <Button variant="bare" size="sm" onClick={() => setReviseFor(null)} className="text-xs font-bold text-slate-500">Cancel</Button>
                            <Button variant="primary" size="sm" disabled={!!busy || reviseNote.trim().length < 5}
                                onClick={() => run(`revise:${reviseFor.docKey}`, async () => {
                                    await revise({ sessionToken, userEmail, bundleId, docKey: reviseFor.docKey, note: reviseNote.trim() });
                                    setReviseFor(null);
                                })}>
                                Record revision request
                            </Button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

