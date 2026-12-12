/**
 * VoxTrigger — the ONE compact, context-aware Vox control every inline
 * surface mounts (ROUND 42, owner spec 2026-12-01): the endorsement editor
 * footer, the Research query dock, message composers, and the Tasks/
 * Events forms. The main ALOA FAB keeps its global flows untouched.
 *
 * The control stays deliberately small so it never crowds an action bar on
 * desktop OR the Capacitor Android APK viewport:
 *
 *   idle       → [mic "Vox"] (+ [sparkles "Reformat"] when the field holds
 *                text and the caller enables reformatting)
 *   listening  → [● 0:12 ▮▮▮▮ live] [■ stop]  — red pulse + elapsed +
 *                4-bar equalizer driven by live mic amplitude (the subtle
 *                audio-activity cue) + the streaming engine chip
 *   formatting → [✨ Refining…] shimmer badge while the Wispr-Flow pass runs
 *
 * Failure states never block the field: the raw transcript survives, so the
 * control offers inline Retry (after a failed formatting pass) and a Raw/
 * Polished toggle (revert-to-raw-transcript safety) as tiny chips.
 */

import React from 'react';
import { useProduct } from '../../contexts/ProductContext';
import { Button } from '../ui';
import { MicrophoneIcon, StopIcon, SparklesIcon, ArrowPathIcon } from '../../constants';
import type { StreamingVox } from '../../hooks/useStreamingVox';

export interface VoxTriggerProps {
    /** The streaming Vox controller the surface owns. */
    vox: StreamingVox;
    /** Accessible name prefix — "Dictate endorsement with Aloa Vox". */
    ariaLabelPrefix?: string;
    /** Show the compact Reformat chip when the target field holds text. */
    reformatAvailable?: boolean;
    /** Hide the "Vox" text label — icon-only trigger for tight bars. */
    iconOnly?: boolean;
    className?: string;
}

/** 4 reactive equalizer bars — the live audio-activity cue. */
const EqualizerBars: React.FC<{ energy: number }> = ({ energy }) => {
    // Four staggered bars: each scales between 25% and 100% of a 14px tall
    // bar, driven by the shared analyser energy with per-bar offsets so the
    // cluster always looks alive even at flat input.
    const levels = [0.9, 0.55, 1.0, 0.7];
    return (
        <span className="flex items-end gap-[2px] h-3.5" aria-hidden="true">
            {levels.map((level, i) => {
                const h = Math.max(3, Math.round((3 + (energy / 100) * 11) * level));
                return (
                    <span
                        key={i}
                        className="w-[3px] rounded-full bg-red-500 dark:bg-red-400"
                        style={{ height: `${Math.min(14, h)}px`, transition: 'height 90ms linear' }}
                    />
                );
            })}
        </span>
    );
};

const formatElapsed = (s: number) =>
    s >= 60
        ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
        : `${s}s`;

export const VoxTrigger: React.FC<VoxTriggerProps> = ({
    vox,
    ariaLabelPrefix = 'Dictation',
    reformatAvailable = false,
    iconOnly = false,
    className = '',
}) => {
    // PRODUCT BOUNDARY (Atrium isolation): the inline Vox dictate control is a
    // legal-practice surface (message composers, task/event/matter forms,
    // research dock, endorsement editor). Pure Atrium workspaces never
    // render it — a single choke point that covers every mount site.
    // Vega/Komplete are unchanged.
    const { isLegal } = useProduct();
    if (!isLegal) return null;
    if (!vox.supported) return null;

    // ── LISTENING: red pulse + elapsed + equalizer + stop ────────────────
    if (vox.status === 'listening') {
        return (
            <div className={`flex items-center gap-1.5 ${className}`} role="status" aria-live="polite">
                <span className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800/60">
                    <span className="relative flex items-center justify-center">
                        <span className="absolute inset-0 rounded-full bg-red-500/25 animate-ping" aria-hidden="true" />
                        <span className="relative w-2 h-2 rounded-full bg-red-500 dark:bg-red-400" aria-hidden="true" />
                    </span>
                    <span className="text-xs font-bold tabular-nums text-red-600 dark:text-red-400 whitespace-nowrap">
                        {formatElapsed(vox.elapsedSeconds)}
                    </span>
                    <EqualizerBars energy={vox.voiceEnergy} />
                    <span className="text-2xs font-bold uppercase tracking-wide text-red-500/80 dark:text-red-400/80 whitespace-nowrap">
                        {vox.engine === 'native' ? 'live' : 'vox'}
                    </span>
                    {vox.interimText && (
                        <span className="hidden sm:inline text-2xs text-red-400/80 dark:text-red-500/80 max-w-[120px] truncate" aria-hidden="true">
                            {vox.interimText.slice(-40)}
                        </span>
                    )}
                </span>
                <Button
                    variant="danger"
                    size="sm"
                    iconOnly
                    icon={StopIcon}
                    onClick={vox.stop}
                    aria-label={`Stop ${ariaLabelPrefix.toLowerCase()} dictation`}
                    title="Stop — words stream in, then a one-pass cleanup refines them for review"
                    className="!px-1.5 !py-1.5"
                />
            </div>
        );
    }

    // ── FORMATTING: shimmer badge while the polish pass runs ────────────
    if (vox.status === 'formatting') {
        return (
            <div className={`flex items-center gap-1.5 ${className}`} role="status" aria-live="polite">
                <span className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-primary-50 dark:bg-primary-900/25 border border-primary-200 dark:border-primary-800/60">
                    {/* Slow-spinning sparkle — the refining-in-progress shimmer. */}
                    <SparklesIcon className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400 animate-spin [animation-duration:1.8s]" />
                    <span className="text-xs font-semibold text-primary-700 dark:text-primary-300 whitespace-nowrap">
                        Refining…
                    </span>
                </span>
            </div>
        );
    }

    // ── IDLE: mic (+ reformat when the field holds text) + recovery chips ─
    return (
        <div className={`flex items-center gap-1.5 ${className}`}>
            <Button
                variant="bare"
                size="sm"
                onClick={() => vox.start()}
                aria-label={`${ariaLabelPrefix} — dictate with Aloa Vox`}
                title={`Dictate with Aloa Vox${vox.engine ? '' : ' — words stream live, then get refined for review'}`}
                className="flex items-center gap-1.5 rounded-lg p-2 text-xs font-semibold text-slate-500 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200 hover:bg-white dark:hover:bg-zinc-700 transition-all whitespace-nowrap"
            >
                <MicrophoneIcon className="w-4 h-4" />
                {!iconOnly && <span>Vox</span>}
            </Button>
            {reformatAvailable && (
                <Button
                    variant="bare"
                    size="sm"
                    onClick={vox.reformat}
                    aria-label={`Reformat ${ariaLabelPrefix.toLowerCase()} text with Aloa Vox`}
                    title="Reformat the existing text — filler out, structure in, facts kept exactly"
                    className="flex items-center gap-1 rounded-lg p-2 text-xs font-semibold text-slate-500 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200 hover:bg-white dark:hover:bg-zinc-700 transition-all whitespace-nowrap"
                >
                    <SparklesIcon className="w-3.5 h-3.5" />
                    {!iconOnly && <span>Reformat</span>}
                </Button>
            )}
            {vox.formatError && (
                <Button
                    variant="bare"
                    size="sm"
                    onClick={vox.retry}
                    aria-label="Retry the failed formatting pass"
                    title={`Retry formatting — your words are kept. (${vox.formatError})`}
                    className="flex items-center gap-1 rounded-lg p-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-900/30 transition-all whitespace-nowrap"
                >
                    <ArrowPathIcon className="w-3.5 h-3.5" />
                    <span>Retry</span>
                </Button>
            )}
            {vox.canRevert && !vox.formatError && (
                <Button
                    variant="bare"
                    size="sm"
                    onClick={vox.revert}
                    aria-label="Revert to the raw dictated transcript"
                    title="Swap between the refined text and your raw dictated words"
                    className="flex items-center gap-1 rounded-lg p-1.5 text-xs font-semibold text-slate-400 dark:text-zinc-500 hover:bg-white dark:hover:bg-zinc-700 transition-all whitespace-nowrap"
                >
                    <span>Raw</span>
                </Button>
            )}
        </div>
    );
};

export default VoxTrigger;
