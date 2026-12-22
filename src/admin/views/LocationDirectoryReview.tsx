/**
 * LocationDirectoryReview — Founder approval queue for the GOVERNED Nigerian
 * location directory.
 *
 * OWNER BRIEF: firm users suggest locations that never made the seeded
 * cod-ab directory (estates, streets, new LGAs, LCDAs, neighbourhoods).
 * Suggestions arrive as pending/unverified rows usable immediately by the
 * SUBMITTER only; they become shared approved directory entries after a
 * Founder decides here. ALOA-X research output is advisory — it informs the
 * decision but never auto-approves anything.
 *
 * QUEUE SURFACE:
 *   1. Stats header (directoryStats: pending / approved / rejected / merged).
 *   2. Status tabs (pending / approved / rejected / merged) driving
 *      listSubmissions + client-side search.
 *   3. Per-submission card: the submitter's ORIGINAL TEXT beside the
 *      normalised candidate, submitter firm, created date, type/landmark/
 *      note/aliases, duplicate candidates (findPotentialDuplicates), the
 *      ALOA-X research report (Confidence / Evidence / Conflicts /
 *      Unresolved questions — when present) and the audit history.
 *   4. Actions: Approve (expandable — canonical name, optional parent
 *      override, aliases), Reject (reason REQUIRED), Request clarification,
 *      Merge into a duplicate, Reclassify (state → area → kind; FCT forces
 *      'area_council'), Run research (advisory report).
 *
 * DATA PATTERN: copied verbatim from RefundRequestsCenter — useConvex() +
 * useEffect + try/catch (NEVER useQuery) so a not-yet-deployed locations
 * module degrades to an empty queue instead of black-screening the founder
 * app. All module references go through `(api as any).locations.*` — untyped
 * until convex codegen knows the module. No optimistic UI — every action
 * refetches; failures toast.
 */

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { useConvex } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useFounderAuth, useFounderToast } from '../FounderContexts';
import { NIGERIA_STATES } from '../../data/nigeriaLocations';
import { findPotentialDuplicates, entryLabel, type DirectoryEntry } from '../../utils/locationSearch';
import { Button, Input, Select, Textarea, Badge, Skeleton } from '../../components/ui';
import {
    MapPin,
    ShieldCheck,
    AlertTriangle,
    CheckCircle2,
    XCircle,
    MessageSquareWarning,
    GitMerge,
    Shuffle,
    FlaskConical,
    Loader2,
    Search,
    History,
    ChevronDown,
    ChevronUp,
} from 'lucide-react';

const CARD = 'bg-white dark:bg-zinc-800 rounded-2xl border border-slate-200 dark:border-zinc-700 p-5 shadow-sm';
const LABEL = 'text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-widest';

const STATUS_TABS = [
    { id: 'pending', label: 'Pending' },
    { id: 'approved', label: 'Approved' },
    { id: 'rejected', label: 'Rejected' },
    { id: 'merged', label: 'Merged' },
] as const;

const STATUS_CHIP: Record<string, string> = {
    pending: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
    approved: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400',
    rejected: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
    merged: 'bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-400',
};

function formatWhen(ms: number | string | null | undefined): string {
    if (ms === null || ms === undefined || ms === '') return '—';
    try {
        const d = typeof ms === 'number' ? new Date(ms) : new Date(ms);
        return Number.isNaN(d.getTime()) ? String(ms) : d.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
    } catch {
        return String(ms);
    }
}

/** Row id — the contract names it `_id`, the deployed listSubmissions
 *  returns `id`; accept either so both backend variants render. */
function rowId(sub: any): string {
    return String(sub?._id ?? sub?.id ?? '');
}

/** Defensive confidence rendering — the research report may carry a 0–1
 *  score, a percentage, or a free-text label. */
function renderConfidence(confidence: unknown): string {
    if (confidence === null || confidence === undefined || confidence === '') return '—';
    if (typeof confidence === 'number') {
        return confidence <= 1 ? `${Math.round(confidence * 100)}%` : `${Math.round(confidence)}%`;
    }
    return String(confidence);
}

/** Normalise an evidence/conflict row (string or {source,url,snippet,...}). */
function evidenceLine(row: unknown): string {
    if (typeof row === 'string') return row;
    if (row && typeof row === 'object') {
        const r = row as Record<string, unknown>;
        const parts = [r.source, r.name, r.title, r.detail, r.snippet, r.url]
            .filter(v => typeof v === 'string' && v)
            .map(String);
        return parts.join(' — ') || JSON.stringify(row);
    }
    return String(row);
}

/** Merge-target option: dynamic APPROVED directory rows are mergeable (the
 *  backend requires an existing approved row); seed duplicates are listed as
 *  disabled context — approving one of those first is the correct path. */
interface MergeCandidate {
    id: string;
    label: string;
    mergeable: boolean;
}

/** Per-submission action panel state (no optimistic UI — panels are local). */
interface PanelState {
    expanded: boolean;
    tab: 'approve' | 'reject' | 'clarify' | 'reclassify' | null;
    canonicalName: string;
    aliases: string;
    overrideStateKey: string;
    overrideAreaName: string;
    rejectReason: string;
    clarifyNote: string;
    mergeTargetId: string;
    mergeCandidates: MergeCandidate[];
    mergeCandidatesLoaded: boolean;
    reclassifyStateKey: string;
    reclassifyAreaName: string;
}

const emptyPanel: PanelState = {
    expanded: false,
    tab: null,
    canonicalName: '',
    aliases: '',
    overrideStateKey: '',
    overrideAreaName: '',
    rejectReason: '',
    clarifyNote: '',
    mergeTargetId: '',
    mergeCandidates: [],
    mergeCandidatesLoaded: false,
    reclassifyStateKey: '',
    reclassifyAreaName: '',
};

export const LocationDirectoryReview: React.FC = () => {
    const { currentUser, bearerToken } = useFounderAuth();
    const { addToast } = useFounderToast();
    const tokenIdentifier = currentUser?.email || currentUser?.tokenIdentifier || '';

    // ─── Data — DEFENSIVE PATTERN (see file header) ───────────────────────
    const convex = useConvex();
    const [stats, setStats] = useState<any>(undefined);
    const [submissions, setSubmissions] = useState<any[] | undefined>(undefined);
    const [statusFilter, setStatusFilter] = useState<string>('pending');
    const [search, setSearch] = useState('');
    const [panels, setPanels] = useState<Record<string, PanelState>>({});
    const [busyAction, setBusyAction] = useState<string | null>(null);
    const [researchingId, setResearchingId] = useState<string | null>(null);

    const fetchData = useCallback(async (cancelledCheck: () => boolean) => {
        // untyped until convex codegen — the generated api predates the module.
        const locationsApi = (api as any).locations;
        try {
            const s = await convex.query(locationsApi.directoryStats, { sessionToken: bearerToken ?? undefined });
            if (!cancelledCheck()) setStats(s);
        } catch (e: any) {
            console.warn('[LocationDirectoryReview] directoryStats failed (backend may not be deployed yet):', e?.message || e);
            if (!cancelledCheck()) setStats(null);
        }
        try {
            const rows = await convex.query(locationsApi.listSubmissions, {
                sessionToken: bearerToken ?? undefined,
                status: statusFilter,
                limit: 200,
            });
            if (!cancelledCheck()) setSubmissions(Array.isArray(rows) ? rows : []);
        } catch (e: any) {
            console.warn('[LocationDirectoryReview] listSubmissions failed (backend may not be deployed yet):', e?.message || e);
            if (!cancelledCheck()) setSubmissions([]);
        }
    }, [convex, bearerToken, statusFilter]);

    useEffect(() => {
        if (!tokenIdentifier || !convex) return;
        let cancelled = false;
        fetchData(() => cancelled);
        const interval = setInterval(() => fetchData(() => cancelled), 30_000);
        return () => { cancelled = true; clearInterval(interval); };
    }, [tokenIdentifier, convex, fetchData]);

    const refresh = async () => {
        await fetchData(() => false);
    };

    // ─── Client-side search ───────────────────────────────────────────────
    const filtered = useMemo(() => {
        if (!submissions || !Array.isArray(submissions)) return [];
        if (!search.trim()) return submissions;
        const q = search.toLowerCase();
        return submissions.filter((s: any) =>
            s.suggestedName?.toLowerCase().includes(q) ||
            s.originalText?.toLowerCase().includes(q) ||
            s.stateName?.toLowerCase().includes(q) ||
            s.areaName?.toLowerCase().includes(q) ||
            s.suggestedByFirmId?.toLowerCase().includes(q)
        );
    }, [submissions, search]);

    // ─── Panel helpers ────────────────────────────────────────────────────
    const getPanel = (id: string): PanelState => panels[id] || emptyPanel;
    const setPanel = (id: string, patch: Partial<PanelState>) =>
        setPanels(prev => ({ ...prev, [id]: { ...(prev[id] || emptyPanel), ...patch } }));

    const toggleExpand = (sub: any) => {
        const subId = String(sub._id);
        const p = getPanel(subId);
        if (!p.expanded) {
            loadMergeCandidates(sub);
            setPanel(subId, {
                expanded: true,
                tab: p.tab || 'approve',
                // Prefill the canonical name with the suggested candidate.
                canonicalName: p.canonicalName || String(sub.suggestedName || sub.name || ''),
                reclassifyStateKey: p.reclassifyStateKey || String(sub.stateKey || ''),
                reclassifyAreaName: p.reclassifyAreaName || String(sub.areaName || ''),
            });
        } else {
            setPanel(subId, { expanded: false, tab: null });
        }
    };

    /** Open a specific action panel (prefilling from the submission once). */
    const openTab = (sub: any, tab: NonNullable<PanelState['tab']>) => {
        const subId = String(sub._id);
        const p = getPanel(subId);
        if (!p.expanded) loadMergeCandidates(sub);
        setPanel(subId, {
            expanded: true,
            tab,
            ...(tab === 'approve' && !p.canonicalName
                ? { canonicalName: String(sub.suggestedName || sub.name || '') }
                : {}),
            ...(tab === 'reclassify' && !p.reclassifyStateKey
                ? { reclassifyStateKey: String(sub.stateKey || ''), reclassifyAreaName: String(sub.areaName || '') }
                : {}),
        });
    };

    /**
     * Populate the merge-target Select. The backend's mergeSubmission only
     * accepts targets that EXIST as approved directory rows, so the mergeable
     * options come from the dynamic approved directory (searchDirectory);
     * the client-side seed duplicates (findPotentialDuplicates) ride along as
     * disabled context — a seed is merged by approving its submission instead.
     */
    const loadMergeCandidates = (sub: any) => {
        const subId = String(sub._id);
        const name = String(sub.suggestedName || sub.name || '');
        const seedCandidates: MergeCandidate[] = findPotentialDuplicates(
            name,
            sub.stateKey ? String(sub.stateKey) : undefined
        )
            .slice(0, 5)
            .map(d => ({ id: d.id, label: entryLabel(d), mergeable: false }));
        setPanel(subId, { mergeCandidates: seedCandidates, mergeCandidatesLoaded: false });
        void (async () => {
            try {
                const rows = await convex.query((api as any).locations.searchDirectory, { // untyped until convex codegen
                    sessionToken: bearerToken ?? undefined,
                    query: name,
                    stateKey: sub.stateKey ? String(sub.stateKey) : undefined,
                    limit: 5,
                });
                const approved: MergeCandidate[] = (Array.isArray(rows) ? rows : [])
                    .filter((r: any) => String(r._id) !== String(subId))
                    .map((r: any) => ({
                        id: String(r._id),
                        label: `${r.name}${r.areaName || r.stateName ? ` — ${[r.areaName, r.stateName].filter(Boolean).join(', ')}` : ''}`,
                        mergeable: true,
                    }));
                setPanel(subId, { mergeCandidates: [...approved, ...seedCandidates], mergeCandidatesLoaded: true });
            } catch {
                // Backend not deployed / query failed — seeds remain as context.
                setPanel(subId, { mergeCandidates: seedCandidates, mergeCandidatesLoaded: true });
            }
        })();
    };

    // ─── Actions (founder sessionToken; refetch on completion) ────────────
    const runAction = async (
        id: string,
        label: string,
        fn: (locationsApi: any) => Promise<unknown>,
        successMessage: string
    ) => {
        setBusyAction(id + label);
        try {
            await fn((api as any).locations); // untyped until convex codegen
            addToast(successMessage, { type: 'success' });
            await refresh();
            return true;
        } catch (e: any) {
            addToast(e?.message?.split('\n')[0] || 'Action failed.', { type: 'error' });
            return false;
        } finally {
            setBusyAction(null);
        }
    };

    const handleApprove = async (sub: any) => {
        const subId = rowId(sub);
        const p = getPanel(subId);
        const canonicalName = p.canonicalName.trim();
        if (!canonicalName) {
            addToast('A canonical name is required to approve.', { type: 'error' });
            return;
        }
        const aliases = p.aliases.split(',').map(a => a.trim()).filter(Boolean);
        const ok = await runAction(
            sub._id,
            'approve',
            locationsApi => locationsApi.approveSubmission({
                sessionToken: bearerToken ?? undefined,
                submissionId: subId,
                canonicalName,
                stateKey: p.overrideStateKey || undefined,
                areaName: p.overrideAreaName || undefined,
                // areaKind follows the override's FCT rule; omitted when no override.
                areaKind: p.overrideStateKey
                    ? (NIGERIA_STATES.find(s => s.key === p.overrideStateKey)?.isFct ? 'area_council' : undefined)
                    : undefined,
                aliases: aliases.length > 0 ? aliases : undefined,
            }),
            `"${canonicalName}" approved into the shared directory.`
        );
        if (ok) setPanel(subId, { expanded: false, tab: null, aliases: '' });
    };

    const handleReject = async (sub: any) => {
        const subId = rowId(sub);
        const p = getPanel(subId);
        const reason = p.rejectReason.trim();
        if (!reason) return; // button is disabled anyway — belt and braces
        const ok = await runAction(
            sub._id,
            'reject',
            locationsApi => locationsApi.rejectSubmission({
                sessionToken: bearerToken ?? undefined,
                submissionId: subId,
                reason,
            }),
            'Submission rejected. The firm has been notified.'
        );
        if (ok) setPanel(subId, { rejectReason: '', expanded: false, tab: null });
    };

    const handleClarify = async (sub: any) => {
        const subId = rowId(sub);
        const p = getPanel(subId);
        const note = p.clarifyNote.trim();
        if (!note) {
            addToast('Write the clarification question first.', { type: 'info' });
            return;
        }
        const ok = await runAction(
            sub._id,
            'clarify',
            locationsApi => locationsApi.requestClarification({
                sessionToken: bearerToken ?? undefined,
                submissionId: subId,
                note,
            }),
            'Clarification requested — the submitter will see your note.'
        );
        if (ok) setPanel(subId, { clarifyNote: '', expanded: false, tab: null });
    };

    const handleMerge = async (sub: any) => {
        const subId = rowId(sub);
        const p = getPanel(subId);
        if (!p.mergeTargetId) {
            addToast('Pick the duplicate this submission should merge into.', { type: 'info' });
            return;
        }
        const ok = await runAction(
            sub._id,
            'merge',
            locationsApi => locationsApi.mergeSubmission({
                sessionToken: bearerToken ?? undefined,
                submissionId: subId,
                targetId: p.mergeTargetId,
            }),
            'Submission merged into the existing directory entry.'
        );
        if (ok) setPanel(subId, { mergeTargetId: '', expanded: false, tab: null });
    };

    const handleReclassify = async (sub: any) => {
        const subId = rowId(sub);
        const p = getPanel(subId);
        if (!p.reclassifyStateKey || !p.reclassifyAreaName) {
            addToast('State and LGA / Area Council are both required to reclassify.', { type: 'error' });
            return;
        }
        const state = NIGERIA_STATES.find(s => s.key === p.reclassifyStateKey);
        const ok = await runAction(
            sub._id,
            'reclassify',
            locationsApi => locationsApi.reclassifySubmission({
                sessionToken: bearerToken ?? undefined,
                submissionId: subId,
                stateKey: p.reclassifyStateKey,
                areaName: p.reclassifyAreaName,
                // FCT has no LGAs — the six councils are always Area Councils.
                areaKind: state?.isFct ? 'area_council' : 'lga',
            }),
            'Submission reclassified.'
        );
        if (ok) setPanel(subId, { expanded: false, tab: null });
    };

    const handleResearch = async (sub: any) => {
        const subId = rowId(sub);
        setResearchingId(subId);
        try {
            await convex.action((api as any).locations.researchLocationSubmission, { // untyped until convex codegen
                sessionToken: bearerToken ?? undefined,
                submissionId: subId,
            });
            addToast('Research complete — the refreshed report is on the card.', { type: 'success' });
            await refresh();
        } catch (e: any) {
            addToast(e?.message?.split('\n')[0] || 'Research failed.', { type: 'error' });
        } finally {
            setResearchingId(null);
        }
    };

    const pendingCount = stats?.pending ?? 0;

    // ─── Render ───────────────────────────────────────────────────────────
    return (
        <div className="h-full overflow-y-auto bg-slate-50 dark:bg-zinc-900 custom-scrollbar">
            <div className="max-w-4xl mx-auto p-4 sm:p-6 pb-24">

                {/* Header */}
                <div className="flex items-start justify-between gap-3 mb-5">
                    <div>
                        <h1 className="text-2xl font-black text-slate-900 dark:text-white flex items-center gap-2">
                            <MapPin className="w-6 h-6 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                            Location Review
                        </h1>
                        <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 max-w-lg">
                            Governed Nigerian location directory. Approve, reject, merge or reclassify firm-submitted locations;
                            research reports are advisory only.
                        </p>
                    </div>
                    <div className="flex-shrink-0 rounded-lg bg-amber-500/10 border border-amber-200 dark:border-amber-900/40 px-4 py-2.5 text-center">
                        <p className="text-2xs font-black text-amber-600 dark:text-amber-400 uppercase tracking-widest">Pending</p>
                        <p className="text-2xl font-black text-amber-700 dark:text-amber-300">{stats === undefined ? '…' : pendingCount}</p>
                    </div>
                </div>

                {/* Stats */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
                    {[
                        { id: 'pending', label: 'Pending', value: stats?.pending, accent: 'text-amber-600 dark:text-amber-400' },
                        { id: 'approved', label: 'Approved', value: stats?.approved, accent: 'text-emerald-600 dark:text-emerald-400' },
                        { id: 'rejected', label: 'Rejected', value: stats?.rejected, accent: 'text-red-600 dark:text-red-400' },
                        { id: 'merged', label: 'Merged', value: stats?.merged, accent: 'text-sky-600 dark:text-sky-400' },
                    ].map(s => (
                        <div key={s.id} className={`${CARD} p-4`}>
                            <p className={LABEL}>{s.label}</p>
                            <p className={`text-xl font-black mt-1 ${s.accent}`}>
                                {stats === undefined ? '—' : (s.value ?? 0)}
                            </p>
                        </div>
                    ))}
                </div>

                {/* Tabs + search */}
                <div className="flex items-center gap-2 flex-wrap mb-4">
                    {STATUS_TABS.map(t => (
                        <Button
                            key={t.id}
                            type="button"
                            variant={statusFilter === t.id ? 'primary' : 'secondary'}
                            size="sm"
                            onClick={() => setStatusFilter(t.id)}
                            className="text-xs font-bold"
                        >
                            {t.label}
                        </Button>
                    ))}
                    <div className="flex-1 min-w-[180px] relative ml-auto">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" aria-hidden="true" />
                        <Input
                            aria-label="Search submissions"
                            type="text"
                            autoComplete="off"
                            value={search}
                            onChange={e => setSearch(e.target.value)}
                            styleVariant="bare"
                            inputClassName="w-full py-2 pl-9 pr-3 text-xs bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg"
                            placeholder="Search name, area, firm…"
                        />
                    </div>
                </div>

                {/* Loading / empty states */}
                {submissions === undefined && (
                    <div className="space-y-3">
                        <Skeleton className="h-28 w-full rounded-2xl" />
                        <Skeleton className="h-28 w-full rounded-2xl" />
                    </div>
                )}
                {submissions !== undefined && filtered.length === 0 && (
                    <div className={`${CARD} text-center py-10`}>
                        <p className="text-sm font-semibold text-slate-600 dark:text-zinc-300">No {statusFilter} submissions.</p>
                        <p className="text-xs text-slate-400 mt-1">
                            {statusFilter === 'pending'
                                ? 'Firm-suggested locations land here for your decision.'
                                : 'Switch tabs to see the other queues.'}
                        </p>
                    </div>
                )}

                {/* Submission cards */}
                <div className="space-y-4">
                    {filtered.map((sub: any) => {
                        const subId = rowId(sub);
                        const p = getPanel(subId);
                        const dupes: DirectoryEntry[] = findPotentialDuplicates(
                            String(sub.suggestedName || sub.name || ''),
                            sub.stateKey ? String(sub.stateKey) : undefined
                        );
                        const research = sub.research;
                        const logs: any[] = Array.isArray(sub.logs) ? sub.logs : [];
                        const overrides = NIGERIA_STATES.find(s => s.key === p.overrideStateKey);
                        const reclassState = NIGERIA_STATES.find(s => s.key === p.reclassifyStateKey);
                        return (
                            <div key={subId} className={CARD}>
                                {/* Side-by-side: original text | normalised candidate */}
                                <div className="flex items-start justify-between gap-3 mb-3">
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1 min-w-0">
                                        <div className="min-w-0">
                                            <p className={LABEL}>Submitter's original text</p>
                                            <p className="mt-1 text-sm text-slate-700 dark:text-zinc-200 break-words bg-slate-50 dark:bg-zinc-900/50 rounded-lg px-3 py-2 border border-slate-100 dark:border-zinc-700/60">
                                                {sub.originalText || '—'}
                                            </p>
                                        </div>
                                        <div className="min-w-0">
                                            <p className={LABEL}>Normalised candidate</p>
                                            <p className="mt-1 text-sm font-bold text-primary-700 dark:text-primary-300 break-words bg-primary-50/60 dark:bg-primary-900/20 rounded-lg px-3 py-2 border border-primary-100 dark:border-primary-900/40">
                                                {sub.suggestedName || sub.name || '—'}
                                                {(sub.stateName || sub.areaName) && (
                                                    <span className="block text-xs font-semibold text-slate-500 dark:text-zinc-400 mt-0.5">
                                                        {[sub.stateName, sub.areaName].filter(Boolean).join(' · ')}
                                                    </span>
                                                )}
                                            </p>
                                        </div>
                                    </div>
                                    <span className={`px-2 py-0.5 text-2xs font-bold uppercase tracking-wide rounded-full flex-shrink-0 ${STATUS_CHIP[sub.status] || 'bg-slate-100 text-slate-600'}`}>
                                        {sub.status}
                                    </span>
                                </div>

                                {/* Meta */}
                                <p className="text-2xs text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1">
                                    <span>Firm: <span className="font-mono">{sub.suggestedByFirmId || '—'}</span></span>
                                    <span>Created {formatWhen(sub.createdAtMs)}</span>
                                    {sub.locationType && <span>Type: <span className="font-semibold">{sub.locationType}</span></span>}
                                    {typeof sub.sourceConfidence === 'number' && <span>Confidence: {renderConfidence(sub.sourceConfidence)}</span>}
                                    {typeof sub.version === 'number' && <span>v{sub.version}</span>}
                                </p>

                                {/* Landmark / note / aliases */}
                                {(sub.landmark || sub.note || (Array.isArray(sub.aliases) && sub.aliases.length > 0)) && (
                                    <div className="mt-3 space-y-1.5">
                                        {sub.landmark && (
                                            <p className="text-xs text-slate-600 dark:text-zinc-300">
                                                <span className={LABEL + ' mr-2'}>Landmark</span>{sub.landmark}
                                            </p>
                                        )}
                                        {sub.note && (
                                            <p className="text-xs text-slate-600 dark:text-zinc-300">
                                                <span className={LABEL + ' mr-2'}>Note</span>{sub.note}
                                            </p>
                                        )}
                                        {Array.isArray(sub.aliases) && sub.aliases.length > 0 && (
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                <span className={LABEL}>Aliases</span>
                                                {sub.aliases.map((a: string, i: number) => (
                                                    <Badge key={i} tone="outline" size="xs">{a}</Badge>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                )}

                                {/* Duplicate candidates */}
                                {dupes.length > 0 && (
                                    <div className="mt-3 rounded-lg border border-sky-200 dark:border-sky-900/40 bg-sky-50/60 dark:bg-sky-900/10 px-3 py-2.5">
                                        <p className="text-2xs font-black text-sky-700 dark:text-sky-400 uppercase tracking-widest mb-1.5 flex items-center gap-1.5">
                                            <GitMerge className="w-3.5 h-3.5" aria-hidden="true" />
                                            Possible duplicates in the directory
                                        </p>
                                        <ul className="space-y-1">
                                            {dupes.slice(0, 5).map(d => (
                                                <li key={d.id} className="text-xs text-slate-600 dark:text-zinc-300">
                                                    <span className="font-semibold">{d.name}</span>
                                                    <span className="text-slate-400"> — {[d.stateName, d.areaName].filter(Boolean).join(', ')}</span>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                )}

                                {/* Research report — ADVISORY ONLY */}
                                {research && (
                                    <div className="mt-3 rounded-lg border border-violet-200 dark:border-violet-900/40 bg-violet-50/50 dark:bg-violet-900/10 px-3 py-2.5">
                                        <p className="text-2xs font-black text-violet-700 dark:text-violet-400 uppercase tracking-widest mb-2 flex items-center gap-1.5">
                                            <FlaskConical className="w-3.5 h-3.5" aria-hidden="true" />
                                            ALOA-X research (advisory)
                                        </p>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            <div>
                                                <p className={LABEL}>Confidence</p>
                                                <p className="text-sm font-bold text-slate-700 dark:text-zinc-200">{renderConfidence(research.confidence)}</p>
                                            </div>
                                            {Array.isArray(research.evidence) && research.evidence.length > 0 && (
                                                <div>
                                                    <p className={LABEL}>Evidence</p>
                                                    <ul className="list-disc list-inside text-xs text-slate-600 dark:text-zinc-300 space-y-0.5">
                                                        {research.evidence.slice(0, 5).map((row: unknown, i: number) => (
                                                            <li key={i}>{evidenceLine(row)}</li>
                                                        ))}
                                                    </ul>
                                                </div>
                                            )}
                                            {Array.isArray(research.conflicts) && research.conflicts.length > 0 && (
                                                <div>
                                                    <p className={LABEL}>Conflicts</p>
                                                    <ul className="list-disc list-inside text-xs text-amber-700 dark:text-amber-400 space-y-0.5">
                                                        {research.conflicts.slice(0, 5).map((row: unknown, i: number) => (
                                                            <li key={i}>{evidenceLine(row)}</li>
                                                        ))}
                                                    </ul>
                                                </div>
                                            )}
                                            {(() => {
                                                const unresolved = research.unresolvedQuestions || research.openQuestions || research.questions;
                                                if (!Array.isArray(unresolved) || unresolved.length === 0) return null;
                                                return (
                                                    <div>
                                                        <p className={LABEL}>Unresolved questions</p>
                                                        <ul className="list-disc list-inside text-xs text-slate-600 dark:text-zinc-300 space-y-0.5">
                                                            {unresolved.slice(0, 5).map((row: unknown, i: number) => (
                                                                <li key={i}>{evidenceLine(row)}</li>
                                                            ))}
                                                        </ul>
                                                    </div>
                                                );
                                            })()}
                                        </div>
                                    </div>
                                )}

                                {/* Audit history */}
                                {logs.length > 0 && (
                                    <div className="mt-3">
                                        <p className={LABEL + ' mb-1.5 flex items-center gap-1.5'}>
                                            <History className="w-3.5 h-3.5" aria-hidden="true" /> Audit history
                                        </p>
                                        <ul className="space-y-1 border-l-2 border-slate-100 dark:border-zinc-700 pl-3">
                                            {logs.slice(-6).map((log: any, i: number) => (
                                                <li key={i} className="text-2xs text-slate-500 dark:text-zinc-400">
                                                    <span className="font-bold text-slate-600 dark:text-zinc-300">{log.action || 'event'}</span>
                                                    {(log.reason || log.note) && <span> — {log.reason || log.note}</span>}
                                                    <span className="ml-1.5 opacity-70">· {formatWhen(log.atMs ?? log.createdAtMs ?? log.at ?? log.ts)}</span>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                )}

                                {/* Action buttons */}
                                <div className="mt-4 pt-3 border-t border-slate-100 dark:border-zinc-700 flex items-center gap-2 flex-wrap">
                                    {sub.status === 'pending' ? (
                                        <>
                                            <Button
                                                type="button"
                                                variant="primary"
                                                size="sm"
                                                icon={p.tab === 'approve' && p.expanded ? ChevronUp : ShieldCheck}
                                                onClick={() => openTab(sub, 'approve')}
                                                className="text-xs font-bold"
                                            >
                                                Approve
                                            </Button>
                                            <Button
                                                type="button"
                                                variant="danger-soft"
                                                size="sm"
                                                icon={p.tab === 'reject' && p.expanded ? ChevronUp : XCircle}
                                                onClick={() => openTab(sub, 'reject')}
                                                className="text-xs font-bold"
                                            >
                                                Reject
                                            </Button>
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                size="sm"
                                                icon={p.tab === 'clarify' && p.expanded ? ChevronUp : MessageSquareWarning}
                                                onClick={() => openTab(sub, 'clarify')}
                                                className="text-xs font-bold"
                                            >
                                                Clarify
                                            </Button>
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                size="sm"
                                                icon={p.tab === 'reclassify' && p.expanded ? ChevronUp : Shuffle}
                                                onClick={() => openTab(sub, 'reclassify')}
                                                className="text-xs font-bold"
                                            >
                                                Reclassify
                                            </Button>
                                        </>
                                    ) : (
                                        <Button
                                            type="button"
                                            variant="secondary"
                                            size="sm"
                                            icon={p.tab === 'reclassify' && p.expanded ? ChevronUp : Shuffle}
                                            onClick={() => openTab(sub, 'reclassify')}
                                            className="text-xs font-bold"
                                        >
                                            Reclassify
                                        </Button>
                                    )}
                                    <Button
                                        type="button"
                                        variant="secondary"
                                        size="sm"
                                        disabled={researchingId !== null}
                                        onClick={() => void handleResearch(sub)}
                                        className="text-xs font-bold"
                                    >
                                        {researchingId === subId ? (
                                            <><Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> Researching…</>
                                        ) : (
                                            <><FlaskConical className="w-3.5 h-3.5" aria-hidden="true" /> Run research</>
                                        )}
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => toggleExpand(sub)}
                                        className="text-xs font-bold"
                                    >
                                        {p.expanded ? 'Hide details' : 'Details'}
                                    </Button>
                                </div>

                                {/* Expanded panels */}
                                {p.expanded && p.tab === 'approve' && (
                                    <div className="mt-3 rounded-lg border border-emerald-200 dark:border-emerald-900/40 bg-emerald-50/50 dark:bg-emerald-900/10 p-3 space-y-2.5">
                                        <Input
                                            label="Canonical name *"
                                            value={p.canonicalName}
                                            onChange={e => setPanel(subId, { canonicalName: e.target.value })}
                                            styleVariant="bare"
                                            inputClassName="w-full bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-sm py-2"
                                        />
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                            <Select
                                                label="Override state (optional)"
                                                value={p.overrideStateKey}
                                                onChange={e => setPanel(subId, { overrideStateKey: e.target.value, overrideAreaName: '' })}
                                                options={[
                                                    { value: '', label: 'Keep submitted classification', disabled: true },
                                                    ...NIGERIA_STATES.map(s => ({ value: s.key, label: s.isFct ? 'FCT — Federal Capital Territory' : s.name })),
                                                ]}
                                                selectClassName="bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-xs sm:text-sm py-2"
                                            />
                                            <Select
                                                label="Override LGA / Area Council"
                                                disabled={!p.overrideStateKey}
                                                value={p.overrideAreaName}
                                                onChange={e => setPanel(subId, { overrideAreaName: e.target.value })}
                                                options={[
                                                    { value: '', label: 'None', disabled: true },
                                                    ...(overrides?.areas || []).map(a => ({
                                                        value: a.name,
                                                        label: a.kind === 'area_council' ? `${a.name} — Area Council` : `${a.name} — LGA`,
                                                    })),
                                                ]}
                                                selectClassName="bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-xs sm:text-sm py-2"
                                            />
                                        </div>
                                        <Input
                                            label="Aliases (comma-separated)"
                                            value={p.aliases}
                                            onChange={e => setPanel(subId, { aliases: e.target.value })}
                                            placeholder="e.g. Magodo II, Gra Isheri"
                                            styleVariant="bare"
                                            inputClassName="w-full bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-sm py-2"
                                        />
                                        <div className="flex justify-end">
                                            <Button
                                                type="button"
                                                variant="primary"
                                                size="sm"
                                                loading={busyAction === subId + 'approve'}
                                                disabled={busyAction === subId + 'approve' || !p.canonicalName.trim()}
                                                onClick={() => void handleApprove(sub)}
                                            >
                                                Approve into shared directory
                                            </Button>
                                        </div>
                                    </div>
                                )}

                                {p.expanded && p.tab === 'reject' && (
                                    <div className="mt-3 rounded-lg border border-red-200 dark:border-red-900/40 bg-red-50/50 dark:bg-red-900/10 p-3 space-y-2.5">
                                        <Textarea
                                            label="Reason (required — shown to the submitter)"
                                            rows={2}
                                            value={p.rejectReason}
                                            onChange={e => setPanel(subId, { rejectReason: e.target.value })}
                                            styleVariant="bare"
                                            textareaClassName="w-full bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-sm py-2"
                                        />
                                        <div className="flex justify-end">
                                            <Button
                                                type="button"
                                                variant="danger"
                                                size="sm"
                                                loading={busyAction === subId + 'reject'}
                                                disabled={!p.rejectReason.trim() || busyAction === subId + 'reject'}
                                                onClick={() => void handleReject(sub)}
                                            >
                                                Reject submission
                                            </Button>
                                        </div>
                                    </div>
                                )}

                                {p.expanded && p.tab === 'clarify' && (
                                    <div className="mt-3 rounded-lg border border-sky-200 dark:border-sky-900/40 bg-sky-50/50 dark:bg-sky-900/10 p-3 space-y-2.5">
                                        <Textarea
                                            label="Clarification note to the submitter"
                                            rows={2}
                                            value={p.clarifyNote}
                                            onChange={e => setPanel(subId, { clarifyNote: e.target.value })}
                                            placeholder="e.g. Is this the estate in Ojodu LCDA or the one in Magodo?"
                                            styleVariant="bare"
                                            textareaClassName="w-full bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-sm py-2"
                                        />
                                        <div className="flex justify-end">
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                size="sm"
                                                loading={busyAction === subId + 'clarify'}
                                                disabled={!p.clarifyNote.trim() || busyAction === subId + 'clarify'}
                                                onClick={() => void handleClarify(sub)}
                                            >
                                                Request clarification
                                            </Button>
                                        </div>
                                    </div>
                                )}

                                {p.expanded && p.tab === 'reclassify' && (
                                    <div className="mt-3 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50/60 dark:bg-zinc-800/40 p-3 space-y-2.5">
                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                            <Select
                                                label="State"
                                                value={p.reclassifyStateKey}
                                                onChange={e => setPanel(subId, { reclassifyStateKey: e.target.value, reclassifyAreaName: '' })}
                                                options={[
                                                    { value: '', label: 'Select state', disabled: true },
                                                    ...NIGERIA_STATES.map(s => ({ value: s.key, label: s.isFct ? 'FCT — Federal Capital Territory' : s.name })),
                                                ]}
                                                selectClassName="bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-xs sm:text-sm py-2"
                                            />
                                            <Select
                                                label="LGA / Area Council"
                                                disabled={!p.reclassifyStateKey}
                                                value={p.reclassifyAreaName}
                                                onChange={e => setPanel(subId, { reclassifyAreaName: e.target.value })}
                                                options={[
                                                    { value: '', label: 'Select area', disabled: true },
                                                    ...(reclassState?.areas || []).map(a => ({
                                                        value: a.name,
                                                        label: a.kind === 'area_council' ? `${a.name} — Area Council` : `${a.name} — LGA`,
                                                    })),
                                                ]}
                                                selectClassName="bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-xs sm:text-sm py-2"
                                            />
                                            <Select
                                                label="Kind"
                                                value={reclassState?.isFct ? 'area_council' : (p.reclassifyAreaName ? 'lga' : '')}
                                                disabled
                                                options={[
                                                    { value: '', label: '—' },
                                                    { value: 'lga', label: 'LGA' },
                                                    { value: 'area_council', label: 'Area Council' },
                                                ]}
                                                hint={reclassState?.isFct ? 'FCT forces Area Council.' : 'Follows the selected state.'}
                                                selectClassName="bg-slate-100 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-xs sm:text-sm py-2"
                                            />
                                        </div>
                                        <div className="flex justify-end">
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                size="sm"
                                                loading={busyAction === subId + 'reclassify'}
                                                disabled={busyAction === subId + 'reclassify' || !p.reclassifyStateKey || !p.reclassifyAreaName}
                                                onClick={() => void handleReclassify(sub)}
                                            >
                                                Save reclassification
                                            </Button>
                                        </div>
                                    </div>
                                )}

                                {/* Merge — offered whenever duplicate candidates exist.
                                    Mergeable targets are dynamic APPROVED rows; seed
                                    duplicates render as disabled context. */}
                                {(dupes.length > 0 || p.mergeCandidates.some(c => c.mergeable)) && (
                                    <div className="mt-3 rounded-lg border border-slate-200 dark:border-zinc-700 p-3 space-y-2.5">
                                        <p className={LABEL + ' flex items-center gap-1.5'}>
                                            <GitMerge className="w-3.5 h-3.5" aria-hidden="true" /> Merge into duplicate
                                        </p>
                                        <div className="flex items-end gap-2 flex-wrap">
                                            <div className="flex-1 min-w-[220px]">
                                                <Select
                                                    label="Target entry"
                                                    value={p.mergeTargetId}
                                                    onChange={e => setPanel(subId, { mergeTargetId: e.target.value })}
                                                    options={[
                                                        { value: '', label: p.mergeCandidatesLoaded ? 'Select the existing entry' : 'Loading approved matches…', disabled: true },
                                                        ...p.mergeCandidates.map(c => ({
                                                            value: c.id,
                                                            label: c.mergeable ? c.label : `${c.label} (seed — approve instead)`,
                                                            disabled: !c.mergeable,
                                                        })),
                                                    ]}
                                                    selectClassName="bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-xs sm:text-sm py-2"
                                                />
                                            </div>
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                size="sm"
                                                loading={busyAction === subId + 'merge'}
                                                disabled={!p.mergeTargetId || busyAction === subId + 'merge'}
                                                onClick={() => void handleMerge(sub)}
                                            >
                                                Merge
                                            </Button>
                                        </div>
                                        {p.mergeCandidatesLoaded && !p.mergeCandidates.some(c => c.mergeable) && (
                                            <p className="text-2xs text-slate-400">
                                                No approved directory row matches this name yet — approve or reclassify instead; seeds become mergeable once approved.
                                            </p>
                                        )}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
};

export default LocationDirectoryReview;
