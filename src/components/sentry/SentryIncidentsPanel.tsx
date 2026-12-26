/**
 * SentryIncidentsPanel — SENTRY INCIDENT MANAGEMENT (decoupling round
 * 2026-12-24, owner brief Phase 5F)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * The incident workflow the Action Centre was missing — creation, category,
 * severity, assignment, escalation, resolution (mandatory note) and an audit
 * history per record. The panel is the FIRM-side surface (the admin console's
 * Operations group); the gate's awareness feed reads the same records through
 * sentryIncidents.listIncidentsForGate.
 *
 * SECURITY (mirrors the backend, never substitutes for it):
 *   • creation — any verified firm user of the estate's organisation, or a
 *     signed-in gatehouse operator at the gate (the gate surfaces report via
 *     the SAME module; this panel covers the admin console author);
 *   • transitions + assignment — ADMIN-ONLY, enforced server-side by
 *     requireAdmin inside convex/sentryIncidents.ts; non-admins simply see
 *     their actions refused;
 *   • tenant isolation + Sentry entitlement are asserted on every call.
 *
 * Honesty rules: incidents are human-created operational records — no CCTV,
 * camera, device or automated-detection claim appears anywhere. Resolving
 * REQUIRES a resolution note (the server refuses without one), and the
 * record's history ledger is rendered verbatim.
 *
 * NOTE (api typing): the module is new; `convex/_generated` is regenerated
 * by the ops-codegen CI round (no local Convex credentials in the sandbox).
 * Until that round lands, function references go through the established
 * `(api as any)` escape hatch (same pattern as BundleWorkflowPanel) — swap to
 * typed references after codegen.
 */
import React, { useMemo, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { Button, Input, Select } from '../ui';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { useGatehouseProperties } from '../../hooks/useGatehouseProperties';

const CATEGORIES = [
    { value: 'unauthorised_access', label: 'Unauthorised access' },
    { value: 'suspicious_activity', label: 'Suspicious activity' },
    { value: 'pass_issue', label: 'Pass / code issue' },
    { value: 'disturbance', label: 'Disturbance' },
    { value: 'property_damage', label: 'Property damage' },
    { value: 'safety_emergency', label: 'Safety / emergency' },
    { value: 'other', label: 'Other' },
] as const;

const SEVERITIES = [
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' },
] as const;

const STATUS_FILTERS = [
    { value: '', label: 'All statuses' },
    { value: 'open', label: 'Open' },
    { value: 'investigating', label: 'Investigating' },
    { value: 'escalated', label: 'Escalated' },
    { value: 'resolved', label: 'Resolved' },
] as const;

const STATUS_STYLES: Record<string, string> = {
    open: 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
    investigating: 'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900',
    escalated: 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900',
    resolved: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
};

const SEVERITY_STYLES: Record<string, string> = {
    low: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700',
    medium: 'bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-900',
    high: 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900',
};

const CATEGORY_LABELS: Record<string, string> = Object.fromEntries(
    CATEGORIES.map((c) => [c.value, c.label]),
);

const ageLabel = (from: number): string => {
    const mins = Math.max(0, Math.round((Date.now() - from) / 60000));
    if (mins < 60) return `${mins} min ago`;
    const hours = Math.round(mins / 60);
    if (hours < 24) return `${hours} h ago`;
    return `${Math.round(hours / 24)} d ago`;
};

interface IncidentRow {
    _id: string;
    propertyId: string;
    category: string;
    severity: string;
    title: string;
    description: string;
    status: string;
    visitorCode?: string;
    reportedByName?: string;
    reportedBySession?: string;
    assignedToName?: string;
    escalatedAt?: number;
    resolvedAt?: number;
    resolutionNote?: string;
    history?: Array<{ at: number; actor: string; action: string; note?: string }>;
    createdAt: number;
}

export interface SentryIncidentsPanelProps {
    /**
     * Initial status filter (the standalone shell's Incident History lens
     * mounts the same panel preset to 'resolved'). Optional — default ''
     * (all statuses), the historical contract.
     */
    defaultStatus?: string;
    /**
     * INTELLIGENCE lens framing (standalone shell): emphasises the
     * resolved/closed record rather than the live workflow. Purely
     * presentational — the workflow, server enforcement and testids are
     * identical.
     */
    historyLens?: boolean;
}

export const SentryIncidentsPanel: React.FC<SentryIncidentsPanelProps> = ({ defaultStatus = '', historyLens = false }) => {
    const { currentUser, bearerToken } = useAuth();
    const { addToast } = useUI();
    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;
    // Server-side the transitions are requireAdmin; this flag only decides
    // whether the console SHOWS the buttons a non-admin could not use.
    const isAdmin = String((currentUser as any)?.role || '') === 'Admin';

    const properties = useGatehouseProperties(firmId);
    const estateNames = useMemo(
        () => Object.fromEntries((properties ?? []).map((p) => [String(p.id), p.name || 'Estate'])),
        [properties],
    );

    const [statusFilter, setStatusFilter] = useState<string>(defaultStatus);
    const list = useQuery(
        (api as any).sentryIncidents.listIncidentsForFirm,
        firmId && sessionToken
            ? { firmId, userEmail, sessionToken, status: statusFilter || undefined, limit: 100 }
            : 'skip',
    ) as IncidentRow[] | undefined;

    const create = useMutation((api as any).sentryIncidents.createIncident);
    const transition = useMutation((api as any).sentryIncidents.updateIncidentStatus);
    const assign = useMutation((api as any).sentryIncidents.assignIncident);

    const [formOpen, setFormOpen] = useState(false);
    const [propertyId, setPropertyId] = useState('');
    const [category, setCategory] = useState<string>('suspicious_activity');
    const [severity, setSeverity] = useState<string>('medium');
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [visitorCode, setVisitorCode] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [formError, setFormError] = useState<string | null>(null);

    // Inline resolution note per incident (resolve refuses without one).
    const [noteFor, setNoteFor] = useState<string | null>(null);
    const [note, setNote] = useState('');

    const counts = useMemo(() => {
        const rows = list ?? [];
        return {
            open: rows.filter((r) => r.status === 'open').length,
            investigating: rows.filter((r) => r.status === 'investigating').length,
            escalated: rows.filter((r) => r.status === 'escalated').length,
        };
    }, [list]);

    const estateOptions = useMemo(
        () => [
            { value: '', label: properties === null ? 'Loading facilities…' : 'Choose a facility…' },
            ...(properties ?? []).map((p) => ({ value: String(p.id), label: p.name || 'Estate' })),
        ],
        [properties],
    );

    const strip = (m: string) => m.replace(/^Uncaught Error: /, '');

    const submitCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!propertyId || busy) return;
        setBusy('create');
        setFormError(null);
        try {
            await create({
                propertyId,
                category,
                severity,
                title: title.trim(),
                description: description.trim(),
                visitorCode: visitorCode.trim() || undefined,
                userEmail,
                sessionToken,
            });
            addToast('Incident logged.', { type: 'success' });
            setTitle(''); setDescription(''); setVisitorCode(''); setSeverity('medium');
            setFormOpen(false);
        } catch (err: any) {
            setFormError(strip(err?.message) || 'Could not log the incident — try again.');
        } finally {
            setBusy(null);
        }
    };

    const doTransition = async (incidentId: string, action: 'investigate' | 'escalate' | 'resolve' | 'reopen') => {
        if (busy) return;
        if (action === 'resolve' && noteFor !== incidentId) {
            setNoteFor(incidentId);
            setNote('');
            return;
        }
        setBusy(incidentId);
        try {
            await transition({
                incidentId,
                action,
                note: action === 'resolve' ? note.trim() : undefined,
                userEmail,
                sessionToken,
            });
            addToast(
                action === 'resolve' ? 'Incident resolved.' : action === 'reopen' ? 'Incident reopened.' : `Incident ${action === 'investigate' ? 'under investigation' : 'escalated'}.`,
                { type: 'success' },
            );
            setNoteFor(null); setNote('');
        } catch (err: any) {
            addToast(strip(err?.message) || 'The action was refused.', { type: 'error' });
        } finally {
            setBusy(null);
        }
    };

    const doAssign = async (incidentId: string) => {
        if (busy || !currentUser?.id) return;
        setBusy(incidentId);
        try {
            await assign({ incidentId, assignedToUserId: String(currentUser.id), userEmail, sessionToken });
            addToast('Assigned to you.', { type: 'success' });
        } catch (err: any) {
            addToast(strip(err?.message) || 'Could not assign.', { type: 'error' });
        } finally {
            setBusy(null);
        }
    };

    return (
        <div data-testid="sentry-incidents-panel">
            {historyLens && (
                <p className="text-xs text-slate-500 dark:text-zinc-400 mb-4 leading-relaxed" data-testid="sentry-incidents-lens-note">
                    The historical record — every resolved (and reopened) incident with its full
                    audit trail. Live incident workflow lives under Operations → Security Incidents;
                    transitions stay admin-only on the server in both views.
                </p>
            )}
            {/* Status strip */}
            <div className="flex flex-wrap items-center gap-2 mb-4">
                <span className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-2xs font-bold" data-testid="sentry-incidents-count-open">
                    <span className={`rounded-full border px-2 py-0.5 ${STATUS_STYLES.open}`}>Open</span>
                    <span className="text-slate-600 dark:text-zinc-300">{counts.open}</span>
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-2xs font-bold" data-testid="sentry-incidents-count-investigating">
                    <span className={`rounded-full border px-2 py-0.5 ${STATUS_STYLES.investigating}`}>Investigating</span>
                    <span className="text-slate-600 dark:text-zinc-300">{counts.investigating}</span>
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-2xs font-bold" data-testid="sentry-incidents-count-escalated">
                    <span className={`rounded-full border px-2 py-0.5 ${STATUS_STYLES.escalated}`}>Escalated</span>
                    <span className="text-slate-600 dark:text-zinc-300">{counts.escalated}</span>
                </span>
                <div className="ml-auto flex items-center gap-2">
                    <div className="w-44">
                        <Select
                            label=""
                            value={statusFilter}
                            onChange={(e) => setStatusFilter(e.target.value)}
                            options={STATUS_FILTERS.map((s) => ({ value: s.value, label: s.label }))}
                        />
                    </div>
                    <Button
                        size="sm"
                        variant={formOpen ? 'ghost' : 'primary'}
                        className="!text-2xs shrink-0"
                        onClick={() => { setFormOpen((v) => !v); setFormError(null); }}
                        aria-expanded={formOpen}
                    >
                        {formOpen ? 'Close form' : 'Report incident'}
                    </Button>
                </div>
            </div>

            {formOpen && (
                <form onSubmit={submitCreate} className="grid gap-3 sm:grid-cols-2 mb-5 rounded-2xl border border-slate-200 dark:border-zinc-700 p-4" data-testid="sentry-incidents-form">
                    <Select label="Estate" value={propertyId} onChange={(e) => setPropertyId(e.target.value)} options={estateOptions} required />
                    <Select label="Category" value={category} onChange={(e) => setCategory(e.target.value)} options={CATEGORIES.map((c) => ({ value: c.value, label: c.label }))} />
                    <Select label="Severity" value={severity} onChange={(e) => setSeverity(e.target.value)} options={SEVERITIES.map((s) => ({ value: s.value, label: s.label }))} />
                    <Input label="Pass / code involved (optional)" value={visitorCode} onChange={(e) => setVisitorCode(e.target.value)} placeholder="e.g. 482913" maxLength={32} />
                    <Input label="Short title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What happened, in one line" required maxLength={120} containerClassName="sm:col-span-2" />
                    <Input
                        label="Description"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="Time, place, people involved (only what is necessary), immediate action taken"
                        required maxLength={2000}
                        containerClassName="sm:col-span-2"
                    />
                    {formError && <p role="alert" className="sm:col-span-2 text-xs font-semibold text-rose-700">{formError}</p>}
                    <div className="sm:col-span-2 flex justify-end">
                        <Button type="submit" variant="primary" loading={busy === 'create'} disabled={busy === 'create' || !propertyId || title.trim().length < 3 || description.trim().length < 3}>
                            Log incident
                        </Button>
                    </div>
                </form>
            )}

            {/* List */}
            {list === undefined ? (
                <p className="text-2xs text-slate-500 dark:text-zinc-400" aria-busy="true">Loading incidents…</p>
            ) : list.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 dark:border-zinc-700 p-6 text-center" data-testid="sentry-incidents-empty">
                    <p className="text-sm font-bold text-slate-700 dark:text-zinc-200">No incidents logged</p>
                    <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-1 leading-relaxed">
                        {statusFilter
                            ? `Nothing with status “${STATUS_FILTERS.find((s) => s.value === statusFilter)?.label ?? statusFilter}”.`
                            : 'Nothing has been reported yet. The gate team can log an incident here or at the gatehouse; this list stays empty until something happens — nothing is invented to fill it.'}
                    </p>
                </div>
            ) : (
                <ul className="space-y-3" data-testid="sentry-incidents-list">
                    {list.map((r) => (
                        <li key={r._id} className="rounded-2xl border border-slate-200 dark:border-zinc-700 p-4" data-testid="sentry-incidents-row">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <span className={`rounded-full border px-2 py-0.5 text-2xs font-bold ${STATUS_STYLES[r.status] ?? ''}`}>{r.status}</span>
                                        <span className={`rounded-full border px-2 py-0.5 text-2xs font-bold ${SEVERITY_STYLES[r.severity] ?? ''}`}>{r.severity}</span>
                                        <span className="rounded-full border border-slate-200 dark:border-zinc-700 px-2 py-0.5 text-2xs font-bold text-slate-600 dark:text-zinc-300">
                                            {CATEGORY_LABELS[r.category] ?? r.category}
                                        </span>
                                        {r.visitorCode && (
                                            <span className="rounded-full border border-slate-200 dark:border-zinc-700 px-2 py-0.5 text-2xs font-bold text-slate-500 dark:text-zinc-400">
                                                pass {r.visitorCode}
                                            </span>
                                        )}
                                    </div>
                                    <p className="mt-1.5 text-sm font-bold text-slate-900 dark:text-zinc-100 break-words">{r.title}</p>
                                    <p className="mt-0.5 text-xs text-slate-600 dark:text-zinc-300 whitespace-pre-line break-words">{r.description}</p>
                                    <p className="mt-1.5 text-2xs text-slate-400 dark:text-zinc-500">
                                        {estateNames[String(r.propertyId)] ?? 'Estate'} · reported {ageLabel(r.createdAt)}
                                        {r.reportedByName ? ` by ${r.reportedByName}` : ''}
                                        {r.reportedBySession ? ` (${r.reportedBySession.startsWith('station:') ? 'gate station' : 'gatehouse shift'})` : ''}
                                        {r.assignedToName ? ` · assigned to ${r.assignedToName}` : ''}
                                    </p>
                                    {r.status === 'resolved' && r.resolutionNote && (
                                        <p className="mt-1.5 text-2xs text-emerald-700 dark:text-emerald-300">
                                            Resolution: {r.resolutionNote}
                                        </p>
                                    )}
                                </div>
                                {isAdmin && r.status !== 'resolved' && (
                                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                        {(r.status === 'open' || r.status === 'escalated') && (
                                            <Button size="sm" variant="dark" className="!text-2xs" loading={busy === r._id} disabled={!!busy} onClick={() => doTransition(r._id, 'investigate')}>
                                                Investigate
                                            </Button>
                                        )}
                                        {r.status !== 'escalated' && (
                                            <Button size="sm" variant="dark" className="!text-2xs" loading={busy === r._id} disabled={!!busy} onClick={() => doTransition(r._id, 'escalate')}>
                                                Escalate
                                            </Button>
                                        )}
                                        <Button size="sm" variant="primary" className="!text-2xs" loading={busy === r._id} disabled={!!busy} onClick={() => doTransition(r._id, 'resolve')}>
                                            Resolve
                                        </Button>
                                        {!r.assignedToName && (
                                            <Button size="sm" variant="ghost" className="!text-2xs" loading={busy === r._id} disabled={!!busy} onClick={() => doAssign(r._id)}>
                                                Assign to me
                                            </Button>
                                        )}
                                    </div>
                                )}
                                {isAdmin && r.status === 'resolved' && (
                                    <Button size="sm" variant="ghost" className="!text-2xs shrink-0" loading={busy === r._id} disabled={!!busy} onClick={() => doTransition(r._id, 'reopen')}>
                                        Reopen
                                    </Button>
                                )}
                            </div>
                            {noteFor === r._id && (
                                <div className="mt-3 rounded-lg border border-slate-200 dark:border-zinc-700 p-3" data-testid="sentry-incidents-note-form">
                                    <Input
                                        label="Resolution note (required)"
                                        value={note}
                                        onChange={(e) => setNote(e.target.value)}
                                        placeholder="What was found, what was done, who was informed"
                                        maxLength={500}
                                        autoFocus
                                    />
                                    <div className="mt-2 flex justify-end gap-2">
                                        <Button size="sm" variant="ghost" className="!text-2xs" onClick={() => { setNoteFor(null); setNote(''); }}>Cancel</Button>
                                        <Button size="sm" variant="primary" className="!text-2xs" loading={busy === r._id} disabled={!!busy || note.trim().length < 3} onClick={() => doTransition(r._id, 'resolve')}>
                                            Resolve with note
                                        </Button>
                                    </div>
                                </div>
                            )}
                            {/* The record's own audit trail, verbatim. */}
                            {r.history && r.history.length > 0 && (
                                <details className="mt-2">
                                    <summary className="text-2xs font-bold text-slate-400 dark:text-zinc-500 cursor-pointer">History ({r.history.length})</summary>
                                    <ul className="mt-1.5 space-y-1">
                                        {[...r.history].reverse().map((h, i) => (
                                            <li key={`${r._id}-h-${i}`} className="text-2xs text-slate-500 dark:text-zinc-400">
                                                {new Date(h.at).toLocaleString('en-NG', { dateStyle: 'short', timeStyle: 'short' })} — {h.actor}: {h.action}{h.note ? ` — ${h.note}` : ''}
                                            </li>
                                        ))}
                                    </ul>
                                </details>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
};

export default SentryIncidentsPanel;
