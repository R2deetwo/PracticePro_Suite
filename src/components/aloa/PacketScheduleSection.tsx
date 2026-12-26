/**
 * packetScheduleSection — the DOCUMENT PACKET workflow + diary schedule UI
 * (legal-workflow round 2026-12-26).
 *
 * Renders the PURE packetSchedule engine over a persisted procedural bundle:
 *   • the derived workflow status (advances ONLY on confirmed events),
 *   • the milestone ladder — service/notice/filing/next-action — with the
 *     three date modes (shared / individual / proposed),
 *   • traceable diary previews (matter → packet → document → event → legal
 *     basis → trigger → dependencies → confirmation status) and the write
 *     path into the events table through the generic createItem writer.
 *
 * The engine (src/legal/packetSchedule.ts) owns every rule; this component
 * only renders state and calls engine actions. All dates are Africa/Lagos
 * day keys; the diary write composes the stored instant through
 * composeLagosEventDate so no UTC conversion can shift a legal date.
 */
import * as React from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { Button, Input } from '../ui';
import {
    PacketSchedule, PacketMilestone, PacketWorkflowStatus, PacketDateMode,
    deriveWorkflowStatus, effectiveStatus, MILESTONE_STATUS_LABEL, WORKFLOW_STATUS_LABEL,
    confirmMilestone, completeMilestone, applyDateMode, toDiaryEventPayload,
    type RecalculationNotice,
} from '../../legal/packetSchedule';
import { composeLagosEventDate, formatLagosDayKeyLong } from '../../utils/lagosDate';

const WORKFLOW_CHIP: Record<PacketWorkflowStatus, string> = {
    awaiting_preparation: 'bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300',
    awaiting_approval: 'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300',
    ready_for_service: 'bg-sky-100 dark:bg-sky-900/30 text-sky-700 dark:text-sky-300',
    awaiting_service_confirmation: 'bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300',
    notice_period_running: 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300',
    next_action_available: 'bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300',
    completed: 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300',
};

const STATUS_CHIP: Record<string, string> = {
    proposed: 'bg-sky-50 dark:bg-sky-900/20 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-900/40',
    confirmed: 'bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900/40',
    completed: 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800',
    superseded: 'bg-slate-50 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400 border border-slate-200 dark:border-zinc-700',
    cancelled: 'bg-rose-50 dark:bg-rose-900/20 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-900/40',
    overdue: 'bg-rose-100 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800',
};

export interface PacketScheduleSectionProps {
    schedule: PacketSchedule;
    docs: Array<{ docKey: string; status: string; required: boolean }>;
    firmId: string;
    /** Auth for the events write (the panel's own session props). */
    sessionToken?: string;
    userEmail?: string;
    matterId?: string | null;
    matterTitle?: string | null;
    /** Fired after a diary write succeeded (the caller may toast). */
    onDiaryWritten?: (milestoneId: string) => void;
    /** Recalculation notices to surface (from the engine's recalculate pass). */
    recalculationNotices?: RecalculationNotice[];
}

export const PacketScheduleSection: React.FC<PacketScheduleSectionProps> = ({
    schedule, docs, firmId, sessionToken, userEmail, matterId, matterTitle, onDiaryWritten, recalculationNotices,
}) => {
    const [dateMode, setDateMode] = React.useState<PacketDateMode>(schedule.dateMode);
    const [sharedDate, setSharedDate] = React.useState('');
    const [individualDates, setIndividualDates] = React.useState<Record<string, string>>({});
    const [draft, setDraft] = React.useState<PacketSchedule>(schedule);
    const [busyId, setBusyId] = React.useState<string | null>(null);
    const createEvent = useMutation((api as any).myFunctions.createItem as any);

    React.useEffect(() => { setDraft(schedule); }, [schedule]);

    const workflow: PacketWorkflowStatus = deriveWorkflowStatus(docs, draft.milestones);
    const visible = draft.milestones.filter((m) => m.status !== 'superseded' && m.status !== 'cancelled');
    const confirmedCount = visible.filter((m) => m.status === 'confirmed' || m.status === 'completed').length;

    const amend = (milestoneId: string, value: string) => {
        setIndividualDates((prev) => ({ ...prev, [milestoneId]: value }));
        setDraft((prev) => applyDateMode(prev, 'individual', { individualDates: { ...individualDates, [milestoneId]: value } }));
    };
    const applyShared = () => {
        if (!sharedDate) return;
        setDraft((prev) => applyDateMode(prev, 'shared', { sharedDate }));
    };

    /** Confirm a milestone and write its traceable diary entry through the
     *  generic events writer. The Lagos day key composes the stored instant —
     *  never a UTC-converted guess. */
    const confirm = async (m: PacketMilestone) => {
        const date = individualDates[m.id] || m.proposedDate || m.confirmedDate;
        if (!date) return;
        setBusyId(m.id);
        try {
            // 1. Confirm in the schedule (the ONLY way the workflow advances).
            const confirmed = confirmMilestone(draft, m.id, date);
            setDraft(confirmed);
            // 2. Diary entry — only CONFIRMED milestones are written.
            const payload = toDiaryEventPayload(confirmed, m.id, { firmId, matterId, matterTitle });
            if (payload.ok) {
                await createEvent({
                    sessionToken,
                    userEmail,
                    table: 'events',
                    data: {
                        firmId: payload.event.firmId,
                        title: payload.event.title,
                        description: payload.event.description ?? null,
                        matterId: payload.event.matterId ?? null,
                        matterTitle: payload.event.matterTitle ?? null,
                        type: payload.event.type,
                        date: composeLagosEventDate(payload.event.dateDayKey),
                        status: payload.event.status,
                        source: payload.event.source,
                        packetRef: payload.event.packetRef,
                    },
                });
            }
            onDiaryWritten?.(m.id);
        } finally {
            setBusyId(null);
        }
    };

    const markCompleted = (m: PacketMilestone) => {
        setDraft((prev) => completeMilestone(prev, m.id));
    };

    const addAllToDiary = async () => {
        const confirmed = draft.milestones.filter((m) => m.status === 'confirmed' && !m.completedAt);
        for (const m of confirmed) {
            await confirm(m);
        }
    };

    return (
        <div className="px-3 pb-3 space-y-2" data-testid="packet-schedule-section">
            {/* Derived workflow status — advances ONLY on confirmed events */}
            <div className="flex items-center gap-2 flex-wrap">
                <span className={`px-2 py-1 rounded-md text-3xs font-black uppercase tracking-wide ${WORKFLOW_CHIP[workflow]}`}>
                    {WORKFLOW_STATUS_LABEL[workflow]}
                </span>
                <span className="text-3xs text-slate-400 dark:text-zinc-500">
                    {confirmedCount} confirmed · {visible.filter((m) => m.status === 'proposed').length} proposed
                </span>
            </div>

            {/* Recalculation notices — counsel is told what moved and why */}
            {recalculationNotices && recalculationNotices.length > 0 && (
                <div className="rounded-lg border border-amber-200 dark:border-amber-900/40 bg-amber-50/70 dark:bg-amber-950/20 px-3 py-2" role="status" data-testid="schedule-recalculation">
                    <p className="text-3xs font-black uppercase tracking-wider text-amber-700 dark:text-amber-400 mb-1">Schedule recalculated — review the affected dates</p>
                    <ul className="space-y-0.5">
                        {recalculationNotices.map((n, i) => (
                            <li key={i} className="text-3xs text-amber-800/90 dark:text-amber-300/90">
                                <span className="font-mono">{n.from}</span> → <span className="font-mono font-bold">{n.to}</span> — {n.reason}
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            {/* Date-mode switch (the three owner modes) */}
            <div className="flex items-center gap-1.5 flex-wrap">
                {(['proposed', 'shared', 'individual'] as PacketDateMode[]).map((mode) => (
                    <Button
                        key={mode}
                        type="button"
                        variant="bare"
                        aria-pressed={dateMode === mode}
                        onClick={() => { setDateMode(mode); if (mode === 'proposed') setDraft(schedule); }}
                        className={`px-2 py-1 rounded-full text-3xs font-bold uppercase tracking-wide border transition-colors ${
                            dateMode === mode
                                ? 'bg-primary-600 text-white border-primary-600'
                                : 'border-slate-200 dark:border-zinc-700 text-slate-500 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-800'
                        }`}
                    >
                        {mode === 'proposed' ? 'Proposed (rule-derived)' : mode === 'shared' ? 'Shared date' : 'Individual dates'}
                    </Button>
                ))}
                {dateMode === 'shared' && (
                    <span className="flex items-center gap-1">
                        <Input
                            type="date"
                            value={sharedDate}
                            onChange={(e) => setSharedDate(e.target.value)}
                            aria-label="Shared date applied to all proposed milestones"
                            styleVariant="bare"
                            containerClassName="mb-0"
                            inputClassName="h-7 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 text-xs text-slate-700 dark:text-zinc-200 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                        />
                        <Button size="sm" variant="secondary" onClick={applyShared} disabled={!sharedDate}>Apply to all</Button>
                    </span>
                )}
            </div>

            {/* Milestone ladder */}
            <ul className="space-y-1.5">
                {visible.map((m) => {
                    const status = effectiveStatus(m);
                    const date = m.confirmedDate ?? m.proposedDate;
                    return (
                        <li key={m.id} className={`p-2.5 rounded-lg border ${STATUS_CHIP[status]}`}>
                            <div className="flex items-start gap-2">
                                <div className="min-w-0 flex-1">
                                    <p className="text-3xs font-black uppercase tracking-wider opacity-80">{m.kind}</p>
                                    <p className="text-xs font-bold leading-snug">{m.title}{m.documentTitle ? ` — ${m.documentTitle}` : ''}</p>
                                    <div className="mt-0.5 flex items-center gap-1.5 flex-wrap text-3xs">
                                        <span className={`px-1.5 py-0.5 rounded font-black uppercase ${STATUS_CHIP[status]}`}>{MILESTONE_STATUS_LABEL[status]}</span>
                                        {date && <span className="font-mono font-bold">{formatLagosDayKeyLong(date)}</span>}
                                        {m.requiresCounselConfirmation && (
                                            <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 font-bold uppercase">
                                                Counsel to confirm
                                            </span>
                                        )}
                                    </div>
                                    {m.basis?.rule && (
                                        <p className="mt-0.5 text-3xs leading-snug opacity-80">
                                            Basis: {m.basis.rule.citation} · {m.basis.rule.counting} · scope {m.basis.rule.territorialScope}
                                            {m.basis.rule.serviceRequirement ? ` · service: ${m.basis.rule.serviceRequirement}` : ''}
                                            {m.basis.calculation?.note ? ` — ${m.basis.calculation.note}` : ''}
                                        </p>
                                    )}
                                    {!m.basis?.rule && m.basis?.triggerDescription && (
                                        <p className="mt-0.5 text-3xs leading-snug opacity-80">Trigger: {m.basis.triggerDescription}</p>
                                    )}
                                    {m.dependsOn.length > 0 && (
                                        <p className="mt-0.5 text-3xs opacity-70">Depends on: {m.dependsOn.join(' · ')}</p>
                                    )}
                                </div>
                                <div className="flex-shrink-0 flex flex-col items-stretch gap-1">
                                    {m.status === 'proposed' && (
                                        <Input
                                            type="date"
                                            value={individualDates[m.id] ?? m.proposedDate ?? ''}
                                            onChange={(e) => amend(m.id, e.target.value)}
                                            aria-label={`Amend date for ${m.title}`}
                                            styleVariant="bare"
                                            containerClassName="mb-0"
                                            inputClassName="h-7 rounded-md border border-white/40 dark:border-zinc-600 bg-white dark:bg-zinc-900 px-1.5 text-3xs text-slate-700 dark:text-zinc-200 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                                        />
                                    )}
                                    {m.status === 'proposed' && (
                                        <Button size="sm" variant="secondary" disabled={busyId === m.id} onClick={() => void confirm(m)}>
                                            {busyId === m.id ? 'Saving…' : 'Confirm + diary'}
                                        </Button>
                                    )}
                                    {m.status === 'confirmed' && !m.completedAt && (
                                        <Button size="sm" variant="ghost" onClick={() => markCompleted(m)}>Mark done</Button>
                                    )}
                                </div>
                            </div>
                        </li>
                    );
                })}
            </ul>

            {confirmedCount > 0 && (
                <Button size="sm" variant="secondary" onClick={() => void addAllToDiary()}>
                    Add all confirmed milestones to the diary
                </Button>
            )}
        </div>
    );
};

export default PacketScheduleSection;
