/**
 * NextActionsStrip — PHASE 3: ONE visible next-actions strip for a matter.
 *
 * When Vox, Court Mode, the packet flow or the intake confirm finishes
 * something on a matter, this strip renders up to three rows: what happened
 * (the artifact, titled from the server row), then the follow-ups as 44 px
 * buttons, plus dismiss. Collapsed to a count chip when the user taps it away.
 *
 * Every action runs through an EXISTING path — the strip writes nothing itself:
 *   • `start_ask`  sends `buildFollowUpPrompt`'s bounded text as a NORMAL,
 *                  visible user message through the standard send function, so
 *                  Phase R, the intent gate and the trust chrome all still apply.
 *   • `create_*`   renders a confirm bar first; only a Confirm click calls the
 *                  creator, which opens the firm's existing modal form (the
 *                  repo's real confirm-first path for creates).
 *   • `open_*`     uses the existing navigation.
 *
 * Empty state renders nothing. Loading renders nothing — no flash.
 * Semantic tokens only; 44 px rows; motion-safe.
 */
import React, { useMemo, useState } from 'react';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { Button } from '../ui';
import { XMarkIcon, ChevronDownIcon, ChevronRightIcon, CheckCircleIcon } from '../../constants';
import { buildFollowUpPrompt, describeFeatureResult, type FeatureResult, type NextAction } from '../../legal/nextActions';

export interface NextActionsStripProps {
    matterId: string;
    /** Sends a bounded, visible user message through the standard send path. */
    onSendFollowUp: (prompt: string) => void;
    /** Opens the bundle workflow for a saved bundle (AloaChat owns that state). */
    onOpenBundle: (bundleId: string | null) => void;
}

const MAX_ROWS = 3;

interface Row {
    id: string;
    source: string;
    artifactTitle: string;
    actions: NextAction[];
}

export const NextActionsStrip: React.FC<NextActionsStripProps> = ({ matterId, onSendFollowUp, onOpenBundle }) => {
    const { currentUser, bearerToken } = useAuth();
    // Navigation and the firm's existing create forms come from the shared UI
    // context, so the strip needs only the two callbacks AloaChat owns.
    const { navigateTo, openModal } = useUI();
    const [collapsed, setCollapsed] = useState(false);
    const [confirming, setConfirming] = useState<{ rowId: string; actionId: string } | null>(null);

    const rows = useQuery(
        api.aloaNextActions.getOpenNextActions,
        currentUser?.id && bearerToken
            ? { matterId, sessionToken: (bearerToken ?? undefined) || undefined }
            : 'skip',
    );

    const setStatusMutation = useMutation(api.aloaNextActions.setNextActionStatus);

    const visible: Row[] = useMemo(
        () => (rows || []).slice(0, MAX_ROWS).map((r: any) => ({
            id: String(r._id),
            source: String(r.source),
            artifactTitle: String(r.artifactTitle || ''),
            actions: Array.isArray(r.actions) ? r.actions.filter((a: any) => a?.status === 'open') : [],
        })),
        [rows],
    );

    const close = async (rowId: string, actionId: string, status: 'done' | 'dismissed') => {
        try {
            await setStatusMutation({
                id: rowId,
                actionId,
                status,
                sessionToken: (bearerToken ?? undefined) || undefined,
            });
        } catch {
            /* a failed status write must never break the follow-up it follows */
        }
    };

    if (!visible || visible.length === 0) return null;

    if (collapsed) {
        return (
            <div className="flex items-center gap-2 px-3 py-1.5 border-t border-hairline bg-surface">
                <Button size="sm" variant="ghost" minTouchTarget icon={ChevronDownIcon} onClick={() => setCollapsed(false)}>
                    {visible.reduce((n, r) => n + r.actions.length, 0)} next actions
                </Button>
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-2 border-t border-hairline bg-surface px-3 py-2 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150">
            {visible.map((row) => (
                <div key={row.id} className="flex flex-col gap-1">
                    <div className="flex items-center gap-1 text-2xs text-muted">
                        <CheckCircleIcon className="h-3 w-3" />
                        <span className="truncate">{describeFeatureResult({ matterId, source: row.source as any, artifact: { type: 'matter', id: row.id }, actions: [] })}: {row.artifactTitle}</span>
                        <Button
                            size="sm"
                            variant="ghost"
                            iconOnly
                            icon={XMarkIcon}
                            aria-label="Dismiss these next actions"
                            onClick={() => {
                                for (const a of row.actions) void close(row.id, a.id, 'dismissed');
                                setCollapsed(true);
                            }}
                        />
                    </div>
                    <div className="flex flex-wrap gap-1">
                        {row.actions.map((action) => {
                            const isConfirming = confirming?.rowId === row.id && confirming.actionId === action.id;
                            return (
                                <span key={action.id} className="flex flex-wrap items-center gap-1">
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        minTouchTarget
                                        onClick={() => {
                                            if (action.kind === 'start_ask') {
                                                const prompt = buildFollowUpPrompt(
                                                    { matterId, source: row.source as any, artifact: { type: 'matter', id: row.id }, actions: row.actions },
                                                    action,
                                                );
                                                onSendFollowUp(prompt);
                                                void close(row.id, action.id, 'done');
                                                return;
                                            }
                                            if (action.kind === 'create_tasks' || action.kind === 'create_event') {
                                                setConfirming(isConfirming ? null : { rowId: row.id, actionId: action.id });
                                                return;
                                            }
                                            if (action.kind === 'open_matter') navigateTo('matterDetail', matterId);
                                            if (action.kind === 'open_bundle') onOpenBundle((action.payload?.bundleId as string) || null);
                                            if (action.kind === 'open_schedule') openModal('newEvent', null, { openedByAloa: true, matterId });
                                            void close(row.id, action.id, 'done');
                                        }}
                                    >
                                        {action.label}
                                    </Button>
                                    {isConfirming ? (
                                        <span className="flex items-center gap-1">
                                            <Button
                                                size="sm"
                                                variant="primary"
                                                minTouchTarget
                                                onClick={() => {
                                                    setConfirming(null);
                                                    // The firm's existing modal forms — the repo's real confirm-first
                                                    // path for creates (a tool handler never writes).
                                                    if (action.kind === 'create_tasks') {
                                                        openModal('newTask', null, { openedByAloa: true, matterId, title: ((action.payload?.items as string[]) || [])[0] || '' });
                                                    }
                                                    if (action.kind === 'create_event') {
                                                        openModal('newEvent', null, { openedByAloa: true, matterId, date: ((action.payload?.deadlines as string[]) || [])[0] || '' });
                                                    }
                                                    void close(row.id, action.id, 'done');
                                                }}
                                            >
                                                Confirm
                                            </Button>
                                            <Button size="sm" variant="ghost" minTouchTarget onClick={() => setConfirming(null)}>Cancel</Button>
                                        </span>
                                    ) : null}
                                </span>
                            );
                        })}
                    </div>
                </div>
            ))}
        </div>
    );
};
